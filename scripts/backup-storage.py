#!/usr/bin/env python3
"""Independent encrypted backup of remaining private Supabase Storage covers."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import uuid

spec = importlib.util.spec_from_file_location("r2_backup", Path(__file__).with_name("backup-r2.py"))
r2 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r2)
common, require = r2.common, r2.require
FORMAT = "engineering-manager-storage-cms-gcm-v1"
ARCHIVE = "storage.tar.cms"
BUCKETS = {"personal-workspace-covers", "site-photos"}
COVERS = "personal-workspace-covers"


def etag(value):
    require(isinstance(value, str) and re.fullmatch(r'"?[0-9a-fA-F]{32}(?:-[0-9]+)?"?', value)
            and value.startswith('"') == value.endswith('"'), "Invalid Storage ETag.")
    return '"' + value.strip('"') + '"'


def inventory(raw):
    buckets = raw["buckets"]
    require(isinstance(buckets, list) and len(buckets) == len(BUCKETS)
            and {b["id"] for b in buckets} == BUCKETS
            and all(b["public"] is False and b["type"] == "STANDARD"
                    and b["versioning_status"] == "DISABLED" for b in buckets),
            "Unknown, public or versioned Storage bucket.")
    require(isinstance(raw["objects"], list), "Invalid Storage catalog.")
    seen = set()
    for row in raw["objects"]:
        require(row["bucket"] == COVERS and isinstance(row["key"], str)
                and re.fullmatch(rf"{r2.UUID}/cover[.]jpg", row["key"])
                and row["key"] not in seen and row["special"] is False
                and row["type"] == "image/jpeg" and isinstance(row["size"], str)
                and re.fullmatch(r"[1-9][0-9]{0,5}", row["size"])
                and int(row["size"]) <= 200000
                and isinstance(row["revision"], str) and row["revision"]
                and isinstance(row["updated_at"], str) and row["updated_at"],
                "Unexpected, unversioned-metadata-missing, or legacy Storage object.")
        etag(row["etag"])
        seen.add(row["key"])
    return raw


def read_catalog():
    return inventory(json.loads(subprocess.check_output(
        ["psql", "-XAt", "-w", "-v", "ON_ERROR_STOP=1", "-f",
         str(Path(__file__).with_name("backup-storage-inventory.sql"))],
        env=common.db_env(), stderr=subprocess.DEVNULL)))


def validate_source(args):
    match = re.fullmatch(r"https://([a-z0-9]{20})[.]storage[.]supabase[.]co/storage/v1/s3", args.endpoint)
    require(match and re.fullmatch(r"[a-z]{2}-[a-z]+-[0-9]+", args.region),
            "Explicit standard Supabase Storage S3 endpoint and region required.")
    ref = match[1]
    env = common.db_env()
    require(env["PGHOST"] == f"db.{ref}.supabase.co" or
            (env["PGHOST"].endswith(".pooler.supabase.com") and env["PGUSER"].endswith("." + ref)),
            "DB and Storage project must match.")


def aws(args, action, *params):
    require(action in ("list-buckets", "list-objects-v2", "get-object"), "Only read operations permitted.")
    validate_source(args)
    extra = [] if action == "list-buckets" else ["--bucket", args.bucket]
    env = dict(os.environ, AWS_PAGER="", AWS_CLI_AUTO_PROMPT="off", AWS_MAX_ATTEMPTS="1",
               AWS_REQUEST_CHECKSUM_CALCULATION="when_required",
               AWS_RESPONSE_CHECKSUM_VALIDATION="when_required", AWS_EC2_METADATA_DISABLED="true")
    return json.loads(subprocess.check_output(
        ["aws", "--endpoint-url", args.endpoint, "--region", args.region, "--no-cli-pager",
         "--no-paginate", "--output", "json", "s3api", action, *extra, *params],
        env=env, stderr=subprocess.DEVNULL))


def listing(args, catalog):
    raw = aws(args, "list-buckets")
    names = [b["Name"] for b in raw["Buckets"]]
    require(len(names) == len(BUCKETS) and set(names) == BUCKETS
            and not raw.get("NextToken") and not raw.get("ContinuationToken")
            and not raw.get("NextContinuationToken") and not raw.get("IsTruncated"),
            "Unexpected or incomplete actual Storage bucket list.")
    result = {}
    for bucket in sorted(BUCKETS):
        args.bucket = bucket
        result[bucket] = r2.list_bucket(args, aws)
    expected = {row["key"]: (int(row["size"]), etag(row["etag"])) for row in catalog["objects"]}
    require(not result["site-photos"] and set(expected) == set(result[COVERS]),
            "Storage catalog/list mismatch.")
    require(all((result[COVERS][k][0], etag(result[COVERS][k][1])) == v for k, v in expected.items()),
            "Storage object size/ETag mismatch.")
    return result


def create(args, *, expected=None, announce=True):
    require(args.maintenance_window_confirmed and args.encrypted_scratch_confirmed,
            "Confirm coordinated write-free window and private encrypted scratch.")
    validate_source(args)
    root = common.private_dir(args.directory)
    pem = common.validated_certificate(args.recipient_cert, args.recipient_sha256)
    catalog = read_catalog()
    before = listing(args, catalog)
    require(expected is None or (catalog, before) == expected,
            "Storage source differs from coordinated inventory.")
    stage = Path(tempfile.mkdtemp(prefix=".incomplete-storage-", dir=root))
    try:
        cert, archive = stage / "recipient.pem", stage / ARCHIVE
        cert.write_bytes(pem)
        hashes = []
        with archive.open("xb") as out:
            with subprocess.Popen(["openssl","cms","-encrypt","-aes-256-gcm","-binary","-stream",
                                   "-outform","DER",str(cert)], stdin=subprocess.PIPE,
                                  stdout=out, stderr=subprocess.DEVNULL) as enc:
                try:
                    with tarfile.open(fileobj=enc.stdin, mode="w|") as tar:
                        r2.add_bytes(tar, "manifest.json", json.dumps({"format": FORMAT,
                            "endpoint": args.endpoint,"catalog": catalog}, sort_keys=True).encode())
                        for index, row in enumerate(catalog["objects"]):
                            scratch = stage / "cover.tmp"
                            args.bucket = COVERS
                            try:
                                response = aws(args,"get-object","--key",row["key"],
                                               "--if-match",etag(row["etag"]),str(scratch))
                                require(etag(response["ETag"]) == etag(row["etag"])
                                        and response["ContentLength"] == int(row["size"])
                                        and scratch.stat().st_size == int(row["size"]),
                                        "Storage download metadata mismatch.")
                                data = scratch.read_bytes()
                                hashes.append(hashlib.sha256(data).hexdigest())
                                r2.add_bytes(tar, r2.member_name(index), data)
                            finally:
                                scratch.unlink(missing_ok=True)
                        r2.add_bytes(tar, "sha256.json", json.dumps(hashes).encode())
                finally:
                    enc.stdin.close()
                require(enc.wait() == 0, "Storage encryption failed.")
        require(archive.stat().st_size > 0 and read_catalog() == catalog
                and listing(args, catalog) == before, "Storage inventory changed during backup.")
        cert.unlink()
        meta = {"format": FORMAT,"objects": len(catalog["objects"]),
                "recipient_certificate_sha256": args.recipient_sha256.lower(),
                "encrypted_bytes": archive.stat().st_size,"encrypted_sha256": common.sha256(archive)}
        (stage / "manifest.json").write_text(json.dumps(meta,indent=2)+"\n")
        common.fsync(archive)
        common.fsync(stage / "manifest.json")
        common.fsync_directory(stage)
        result = root / ("storage-" + uuid.uuid4().hex)
        stage.rename(result)
        common.fsync_directory(root)
        if announce:
            print(result)
        return result
    finally:
        if stage.exists():
            shutil.rmtree(stage)


def read_tar(stream, meta):
    def member(tar,name,limit):
        entry=tar.next()
        require(entry is not None and entry.isfile() and entry.name==name and entry.size<=limit,
                "Invalid Storage archive member.")
        return tar.extractfile(entry).read()
    with tarfile.open(fileobj=stream,mode="r|") as tar:
        manifest=json.loads(member(tar,"manifest.json",256*1024*1024))
        require(manifest["format"]==FORMAT,"Invalid Storage archive format.")
        catalog=inventory(manifest["catalog"])
        require(len(catalog["objects"])==meta["objects"],"Storage count mismatch.")
        hashes=[]
        for i,row in enumerate(catalog["objects"]):
            data=member(tar,r2.member_name(i),int(row["size"]))
            require(len(data)==int(row["size"]),"Storage byte count mismatch.")
            hashes.append(hashlib.sha256(data).hexdigest())
        require(json.loads(member(tar,"sha256.json",max(2,70*len(hashes))))==hashes
                and tar.next() is None,"Storage member hash or archive structure mismatch.")
    while stream.read(1024*1024):
        pass


def verify(args):
    folder=common.private_dir(args.backup)
    archive, meta_path=folder/ARCHIVE,folder/"manifest.json"
    for p in (archive,meta_path):
        require(p.is_file() and not p.is_symlink() and p.stat().st_uid==os.getuid()
                and not p.stat().st_mode&0o077,"Missing or non-private backup component.")
    meta=json.loads(meta_path.read_text())
    require(meta["format"]==FORMAT and meta["recipient_certificate_sha256"]==args.recipient_sha256.lower()
            and meta["encrypted_bytes"]==archive.stat().st_size
            and meta["encrypted_sha256"]==common.sha256(archive),"Storage encrypted archive mismatch.")
    common.validated_certificate(args.recipient_cert,args.recipient_sha256)
    key=args.private_key.resolve(strict=True)
    require(key.is_file() and key.stat().st_uid==os.getuid() and not key.stat().st_mode&0o077
            and common.REPO not in key.parents,"Private key must be operator-owned outside repository.")
    with subprocess.Popen(["openssl","cms","-decrypt","-binary","-inform","DER","-in",str(archive),
                           "-recip",str(args.recipient_cert),"-inkey",str(key)],
                          stdout=subprocess.PIPE,stderr=subprocess.DEVNULL) as dec:
        try:
            read_tar(dec.stdout,meta)
        finally:
            dec.stdout.close()
        require(dec.wait()==0,"Storage archive authentication failed.")
    print("Storage archive authenticated; actual restoration still required.")


def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest="command",required=True)
    make,check=sub.add_parser("create"),sub.add_parser("verify")
    for p in (make,check):
        p.add_argument("--recipient-cert",required=True,type=Path)
        p.add_argument("--recipient-sha256",required=True)
    make.add_argument("--directory",required=True)
    make.add_argument("--endpoint",required=True)
    make.add_argument("--region",required=True)
    make.add_argument("--maintenance-window-confirmed",action="store_true")
    make.add_argument("--encrypted-scratch-confirmed",action="store_true")
    check.add_argument("--backup",required=True)
    check.add_argument("--private-key",required=True,type=Path)
    args=parser.parse_args()
    try:
        (create if args.command=="create" else verify)(args)
    except (ValueError,TypeError,KeyError,OSError,subprocess.SubprocessError,tarfile.TarError) as exc:
        parser.exit(1,f"Storage backup failed ({type(exc).__name__}). See operator checklist.\n")


if __name__=="__main__":
    main()
