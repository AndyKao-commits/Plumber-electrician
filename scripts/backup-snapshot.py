#!/usr/bin/env python3
"""Coordinate three operator backups in one externally enforced write-free window."""
import argparse
import contextlib
import datetime as dt
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
import uuid

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location("snapshot_" + name, HERE / ("backup-" + name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


db, r2, storage = (load(name) for name in ("database","r2","storage"))
COMPONENTS = {"database": db, "r2": r2, "storage": storage}
FORMAT = "engineering-manager-coordinated-snapshot-v1"
INDEX = "snapshot.json"


def require(condition, message):
    if not condition:
        raise ValueError(message)


@contextlib.contextmanager
def profile(name):
    require(re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", name), "Explicit AWS profile required.")
    # An ambient credential can override the intended profile; fail instead of
    # accidentally sending the same credential to two different providers.
    require(not any(os.environ.get(k) for k in (
        "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN",
        "AWS_SECURITY_TOKEN", "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_ROLE_ARN",
        "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI", "AWS_CONTAINER_CREDENTIALS_FULL_URI")),
        "Remove ambient AWS credentials before using dedicated profiles.")
    saved = {k: os.environ.get(k) for k in ("AWS_PROFILE","AWS_DEFAULT_PROFILE")}
    try:
        os.environ.update(AWS_PROFILE=name,AWS_DEFAULT_PROFILE=name)
        yield
    finally:
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key,None)
            else:
                os.environ[key]=value


def catalog_sql():
    # One SQL statement gives both catalogs the same PostgreSQL snapshot.
    # No schema mutations or long-lived transaction across external APIs.
    queries = [(HERE / f"backup-{name}-inventory.sql").read_text().strip().rstrip(";")
               for name in ("r2","storage")]
    return f"SELECT jsonb_build_object('r2', ({queries[0]}\n), 'storage', ({queries[1]}\n));"


def catalogs():
    raw = json.loads(subprocess.check_output(["psql","-XAt","-w","-v","ON_ERROR_STOP=1","-c",catalog_sql()],
                                             env=db.db_env(),stderr=subprocess.DEVNULL))
    rc, sc = r2.inventory(raw["r2"]), storage.inventory(raw["storage"])
    require(rc["other_storage"] == len(sc["objects"]), "Database attachment scopes disagree.")
    return rc, sc


def capture(args, ra, sa):
    rc, sc = catalogs()
    with profile(args.r2_profile):
        rl = r2.list_bucket(ra)
        r2.reconcile(rc,rl)
    with profile(args.storage_profile):
        sl = storage.listing(sa,sc)
    return (rc,rl),(sc,sl)


def component_args(args, stage):
    common = dict(directory=stage,recipient_cert=args.recipient_cert,
                  recipient_sha256=args.recipient_sha256,maintenance_window_confirmed=True,
                  encrypted_scratch_confirmed=True)
    return (SimpleNamespace(**common),
            SimpleNamespace(**common,endpoint=args.r2_endpoint,bucket=args.r2_bucket),
            SimpleNamespace(**common,endpoint=args.storage_endpoint,region=args.storage_region))


def private_regular(path):
    require(path.is_file() and not path.is_symlink() and path.stat().st_uid == os.getuid()
            and not path.stat().st_mode & 0o077, "Missing or non-private snapshot file.")
    return path


def component_record(folder, name):
    module = COMPONENTS[name]
    require(not folder.is_symlink(), "Snapshot component may not be a symlink.")
    db.private_dir(folder)
    require({p.name for p in folder.iterdir()} == {"manifest.json",module.ARCHIVE},
            "Unexpected or incomplete snapshot component.")
    path=private_regular(folder/"manifest.json")
    archive=private_regular(folder/module.ARCHIVE)
    meta=json.loads(path.read_text())
    require(meta["format"] == module.FORMAT and meta["encrypted_bytes"] == archive.stat().st_size
            and meta["encrypted_sha256"] == db.sha256(archive),"Snapshot component integrity mismatch.")
    return {"manifest_sha256":db.sha256(path),"encrypted_sha256":meta["encrypted_sha256"],
            "encrypted_bytes":meta["encrypted_bytes"]},meta


def inspect(folder, index):
    require(index["format"]==FORMAT and set(index["components"])==set(COMPONENTS),
            "Unexpected snapshot format or component set.")
    require({p.name for p in folder.iterdir()}=={INDEX,*COMPONENTS},"Unexpected snapshot directory contents.")
    metas={}
    for name in COMPONENTS:
        record,meta=component_record(folder/name,name)
        require(record==index["components"][name]
                and meta["recipient_certificate_sha256"]==index["recipient_certificate_sha256"],
                "Snapshot component substitution or certificate mismatch.")
        metas[name]=meta
    require(metas["r2"]["other_storage_objects_not_backed_up"]==metas["storage"]["objects"]
            and index["r2_objects"]==metas["r2"]["objects"]
            and index["storage_objects"]==metas["storage"]["objects"],"Snapshot attachment counts disagree.")
    return metas


def create(args):
    require(args.maintenance_window_confirmed and args.encrypted_scratch_confirmed,
            "Confirm actual coordinated write-free window and encrypted private disk.")
    require(args.r2_profile!=args.storage_profile,"Separate R2 and Supabase Storage profiles required.")
    root=db.private_dir(args.directory)
    db.validated_certificate(args.recipient_cert,args.recipient_sha256)
    stage=Path(tempfile.mkdtemp(prefix=".incomplete-snapshot-",dir=root))
    try:
        da,ra,sa=component_args(args,stage)
        storage.validate_source(sa)
        started=dt.datetime.now(dt.timezone.utc)
        before=capture(args,ra,sa)
        db.create(da,announce=False).rename(stage/"database")
        with profile(args.r2_profile):
            r2.create(ra,expected=before[0],announce=False).rename(stage/"r2")
        with profile(args.storage_profile):
            storage.create(sa,expected=before[1],announce=False).rename(stage/"storage")
        require(capture(args,ra,sa)==before,"Coordinated catalog or physical inventory changed.")
        records={name:component_record(stage/name,name)[0] for name in COMPONENTS}
        snapshot_id=uuid.uuid4().hex
        index={"format":FORMAT,"snapshot_id":snapshot_id,
               "started_at":started.isoformat(),"completed_at":dt.datetime.now(dt.timezone.utc).isoformat(),
               "recipient_certificate_sha256":args.recipient_sha256.lower(),
               "r2_objects":len(before[0][0]["objects"]),"storage_objects":len(before[1][0]["objects"]),
               "components":records,"write_free_window":"operator-attested-not-enforced-by-tool"}
        path=stage/INDEX
        path.write_text(json.dumps(index,indent=2)+"\n")
        inspect(stage,index)
        fingerprint=db.sha256(path)
        db.fsync(path)
        db.fsync_directory(stage)
        result=root/("snapshot-"+snapshot_id)
        stage.rename(result)
        db.fsync_directory(root)
        print(result)
        print("Snapshot manifest SHA-256: "+fingerprint)
        return result,fingerprint
    finally:
        if stage.exists():
            shutil.rmtree(stage)


def verify(args):
    folder=db.private_dir(args.backup)
    path=private_regular(folder/INDEX)
    require(re.fullmatch(r"[0-9a-fA-F]{64}",args.manifest_sha256)
            and db.sha256(path)==args.manifest_sha256.lower(),"Independent snapshot manifest fingerprint mismatch.")
    index=json.loads(path.read_text())
    require(index["recipient_certificate_sha256"]==args.recipient_sha256.lower(),
            "Snapshot recipient mismatch.")
    inspect(folder,index)
    for name,module in COMPONENTS.items():
        module.verify(SimpleNamespace(backup=folder/name,recipient_cert=args.recipient_cert,
                      recipient_sha256=args.recipient_sha256,private_key=args.private_key))
    print("Coordinated snapshot authenticated; actual restoration and maintenance evidence still required.")


def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest="command",required=True)
    make,check=sub.add_parser("create"),sub.add_parser("verify")
    for p in (make,check):
        p.add_argument("--recipient-cert",required=True,type=Path)
        p.add_argument("--recipient-sha256",required=True)
    for name in ("directory","r2-endpoint","r2-bucket","r2-profile","storage-endpoint","storage-region","storage-profile"):
        make.add_argument("--"+name,required=True)
    make.add_argument("--maintenance-window-confirmed",action="store_true")
    make.add_argument("--encrypted-scratch-confirmed",action="store_true")
    check.add_argument("--backup",required=True)
    check.add_argument("--private-key",required=True,type=Path)
    check.add_argument("--manifest-sha256",required=True)
    args=parser.parse_args()
    try:
        (create if args.command=="create" else verify)(args)
    except (ValueError,TypeError,KeyError,OSError,subprocess.SubprocessError) as exc:
        parser.exit(1,f"Coordinated backup failed ({type(exc).__name__}); no completed snapshot on failure.\n")


if __name__=="__main__":
    main()
