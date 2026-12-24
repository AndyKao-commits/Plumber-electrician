#!/usr/bin/env python3
"""Operator-only encrypted R2 backup and guarded recovery-bucket restore."""
import argparse
import datetime as dt
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import uuid

spec = importlib.util.spec_from_file_location("db_backup", Path(__file__).with_name("backup-database.py"))
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)
FORMAT = "engineering-manager-r2-cms-gcm-v1"
ARCHIVE = "r2.tar.cms"
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
KEY = re.compile(rf"{UUID}/{UUID}/(?:r2/{UUID}|legacy/{UUID}/[0-9a-f]{{64}})")
HASH = re.compile(r"[0-9a-f]{64}")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def inventory(raw):
    require(isinstance(raw, dict) and raw.get("mode") == "r2", "Final R2 provider mode required.")
    require(raw.get("unresolved") == 0 and raw.get("legacy_storage") == 0,
            "Unresolved media operations or remaining legacy Storage objects.")
    require(type(raw.get("other_storage")) is int and raw["other_storage"] >= 0,
            "Missing independent Storage scope count.")
    require(isinstance(raw.get("objects"), list), "Invalid catalog.")
    keys = set()
    for row in raw["objects"]:
        require(isinstance(row, dict) and isinstance(row.get("object_key"), str)
                and KEY.fullmatch(row["object_key"]) and row["object_key"] not in keys
                and type(row.get("byte_size")) is int and 0 < row["byte_size"] <= 2_000_000_000
                and isinstance(row.get("sha256"), str) and HASH.fullmatch(row["sha256"])
                and row.get("content_type") in ("image/jpeg", "image/png", "image/webp", "image/heic", "image/heif")
                and isinstance(row.get("revision"), str) and row["revision"],
                "Invalid or duplicate catalog object.")
        require("/legacy/" not in row["object_key"] or row["object_key"].endswith("/" + row["sha256"]),
                "Legacy alias hash mismatch.")
        keys.add(row["object_key"])
    return raw


def read_catalog():
    raw = subprocess.check_output(
        ["psql", "-XAt", "-w", "-v", "ON_ERROR_STOP=1", "-f",
         str(Path(__file__).with_name("backup-r2-inventory.sql"))],
        env=common.db_env(), stderr=subprocess.DEVNULL)
    return inventory(json.loads(raw))


def validate_bucket(endpoint, bucket):
    require(isinstance(endpoint, str) and isinstance(bucket, str)
            and re.fullmatch(r"https://[0-9a-f]{32}\.r2\.cloudflarestorage\.com", endpoint)
            and re.fullmatch(r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", bucket),
            "Explicit standard R2 account endpoint and bucket required.")


def aws(args, *cmd):
    validate_bucket(args.endpoint, args.bucket)
    env = os.environ.copy()
    env.update(AWS_PAGER="", AWS_CLI_AUTO_PROMPT="off", AWS_MAX_ATTEMPTS="1",
               AWS_REQUEST_CHECKSUM_CALCULATION="when_required",
               AWS_RESPONSE_CHECKSUM_VALIDATION="when_required", AWS_EC2_METADATA_DISABLED="true")
    output = subprocess.check_output(
        ["aws", "--endpoint-url", args.endpoint, "--region", "auto", "--no-cli-pager",
         "--no-paginate", "--output", "json", "s3api", *cmd, "--bucket", args.bucket],
        env=env, stderr=subprocess.DEVNULL)
    return json.loads(output)


def list_bucket(args, transport=None):
    transport = transport or aws
    rows, seen_tokens = {}, set()
    token = None
    while True:
        extra = ["--continuation-token", token] if token else []
        page = transport(args, "list-objects-v2", *extra)
        require(isinstance(page, dict) and type(page.get("IsTruncated")) is bool
                and isinstance(page.get("Contents", []), list), "Invalid R2 listing.")
        for row in page.get("Contents", []):
            key, size, etag, modified = (row.get(k) for k in ("Key", "Size", "ETag", "LastModified"))
            require(isinstance(key, str) and key not in rows and type(size) is int
                    and size >= 0 and isinstance(etag, str) and bool(etag)
                    and isinstance(modified, str) and bool(modified), "Invalid or duplicate R2 listing.")
            rows[key] = (size, etag, modified)
        if not page["IsTruncated"]:
            return rows
        token = page.get("NextContinuationToken")
        require(isinstance(token, str) and token and token not in seen_tokens, "Incomplete R2 pagination.")
        seen_tokens.add(token)


def reconcile(catalog, listing):
    expected = {r["object_key"]: r["byte_size"] for r in catalog["objects"]}
    require(set(expected) == set(listing), "R2 catalog/list mismatch (missing or untracked objects).")
    require(all(listing[k][0] == n for k, n in expected.items()), "R2 object size mismatch.")


def download(args, row, listed, path):
    result = aws(args, "get-object", "--key", row["object_key"], "--if-match", listed[1], str(path))
    require(result.get("ETag") == listed[1] and result.get("ContentLength") == row["byte_size"]
            and path.stat().st_size == row["byte_size"] and common.sha256(path) == row["sha256"],
            "R2 downloaded object metadata or SHA-256 mismatch.")


def add_bytes(tar, name, data):
    entry = tarfile.TarInfo(name)
    entry.size = len(data)
    entry.mode = 0o600
    tar.addfile(entry, io.BytesIO(data))


def member_name(index):
    return f"objects/{index:012d}"


def create(args, *, expected=None, announce=True):
    require(args.maintenance_window_confirmed, "Confirm a coordinated write-free maintenance window.")
    root = common.private_dir(args.directory)
    # AWS CLI stages one object at a time: require explicitly encrypted disk.
    require(args.encrypted_scratch_confirmed, "Confirm the private backup directory is on encrypted storage.")
    pem = common.validated_certificate(args.recipient_cert, args.recipient_sha256)
    catalog = read_catalog()
    before = list_bucket(args)
    reconcile(catalog, before)
    require(expected is None or (catalog, before) == expected,
            "R2 source differs from coordinated inventory.")
    stage = Path(tempfile.mkdtemp(prefix=".incomplete-r2-", dir=root))
    try:
        archive = stage / ARCHIVE
        cert = stage / "recipient.pem"
        cert.write_bytes(pem)
        manifest = {"format": FORMAT, "endpoint": args.endpoint, "bucket": args.bucket, "catalog": catalog,
                    "created_at": dt.datetime.now(dt.timezone.utc).isoformat()}
        with archive.open("xb") as out:
            with subprocess.Popen(["openssl", "cms", "-encrypt", "-aes-256-gcm", "-binary", "-stream",
                                   "-outform", "DER", str(cert)], stdin=subprocess.PIPE,
                                  stdout=out, stderr=subprocess.DEVNULL) as enc:
                try:
                    with tarfile.open(fileobj=enc.stdin, mode="w|") as tar:
                        add_bytes(tar, "manifest.json", json.dumps(manifest, sort_keys=True).encode())
                        for index, row in enumerate(catalog["objects"]):
                            scratch = stage / "object.tmp"
                            try:
                                download(args, row, before[row["object_key"]], scratch)
                                entry = tarfile.TarInfo(member_name(index))
                                entry.size = row["byte_size"]
                                entry.mode = 0o600
                                with scratch.open("rb") as src:
                                    tar.addfile(entry, src)
                            finally:
                                scratch.unlink(missing_ok=True)
                finally:
                    enc.stdin.close()
                require(enc.wait() == 0, "R2 archive encryption failed.")
        require(archive.stat().st_size > 0, "Empty encrypted R2 archive.")
        require(read_catalog() == catalog and list_bucket(args) == before,
                "R2 inventory changed during backup; no completed backup published.")
        cert.unlink()
        meta = {"format": FORMAT, "objects": len(catalog["objects"]),
                "other_storage_objects_not_backed_up": catalog["other_storage"],
                "recipient_certificate_sha256": args.recipient_sha256.lower(),
                "encrypted_bytes": archive.stat().st_size, "encrypted_sha256": common.sha256(archive)}
        (stage / "manifest.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
        common.fsync(archive)
        common.fsync(stage / "manifest.json")
        common.fsync_directory(stage)
        result = root / ("r2-" + uuid.uuid4().hex)
        stage.rename(result)
        common.fsync_directory(root)
        if announce:
            print(result)
        return result
    finally:
        if stage.exists():
            shutil.rmtree(stage)


def read_tar(stream, meta):
    with tarfile.open(fileobj=stream, mode="r|") as tar:
        header = tar.next()
        require(header is not None and header.isfile() and header.name == "manifest.json"
                and header.size <= 256 * 1024 * 1024, "Invalid encrypted R2 manifest.")
        inner = json.load(tar.extractfile(header))
        require(inner.get("format") == FORMAT, "Wrong R2 archive format.")
        catalog = inventory(inner["catalog"])
        require(len(catalog["objects"]) == meta["objects"]
                and catalog["other_storage"] == meta["other_storage_objects_not_backed_up"],
                "R2 manifest count mismatch.")
        for index, row in enumerate(catalog["objects"]):
            entry = tar.next()
            require(entry is not None and entry.isfile() and entry.name == member_name(index)
                    and entry.size == row["byte_size"], "Missing or unexpected R2 archive member.")
            src = tar.extractfile(entry)
            h = hashlib.sha256()
            for chunk in iter(lambda: src.read(1024 * 1024), b""):
                h.update(chunk)
            require(h.hexdigest() == row["sha256"], "R2 archive member SHA-256 mismatch.")
        require(tar.next() is None, "Unexpected additional R2 archive member.")
    # Read through EOF before trusting OpenSSL's final authentication status.
    while stream.read(1024 * 1024):
        pass
    return inner


def verify(args):
    folder = common.private_dir(args.backup)
    archive, meta_path = folder / ARCHIVE, folder / "manifest.json"
    for p in (archive, meta_path):
        require(p.is_file() and not p.is_symlink() and p.stat().st_uid == os.getuid()
                and not p.stat().st_mode & 0o077, "Missing or non-private backup component.")
    meta = json.loads(meta_path.read_text())
    require(meta.get("format") == FORMAT and meta.get("recipient_certificate_sha256") == args.recipient_sha256.lower()
            and meta.get("encrypted_bytes") == archive.stat().st_size
            and meta.get("encrypted_sha256") == common.sha256(archive), "R2 encrypted archive integrity mismatch.")
    common.validated_certificate(args.recipient_cert, args.recipient_sha256)
    key = args.private_key.resolve(strict=True)
    require(key.is_file() and key.stat().st_uid == os.getuid() and not key.stat().st_mode & 0o077
            and common.REPO not in key.parents, "Private key must be operator-owned, mode 0600, outside repository.")
    with subprocess.Popen(["openssl", "cms", "-decrypt", "-binary", "-inform", "DER",
                           "-in", str(archive), "-recip", str(args.recipient_cert), "-inkey", str(key)],
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as dec:
        try:
            read_tar(dec.stdout, meta)
        finally:
            dec.stdout.close()
        require(dec.wait() == 0, "R2 archive authentication failed.")
    print("R2 archive authenticated and all member hashes verified; Storage and restoration remain separate.")



def restore(args):
    require(args.recovery_target_empty_confirmed, "Confirm an empty disposable recovery target.")
    require(args.encrypted_scratch_confirmed, "Confirm encrypted recovery scratch storage.")
    folder, scratch_root = common.private_dir(args.backup), common.private_dir(args.scratch_directory)
    archive, meta_path = folder / ARCHIVE, folder / "manifest.json"
    for p in (archive, meta_path):
        require(p.is_file() and not p.is_symlink() and p.stat().st_uid == os.getuid()
                and not p.stat().st_mode & 0o077, "Missing or non-private backup component.")
    meta = json.loads(meta_path.read_text())
    require(meta.get("format") == FORMAT
            and meta.get("recipient_certificate_sha256") == args.recipient_sha256.lower()
            and meta.get("encrypted_bytes") == archive.stat().st_size
            and meta.get("encrypted_sha256") == common.sha256(archive),
            "R2 encrypted archive integrity mismatch.")
    common.validated_certificate(args.recipient_cert, args.recipient_sha256)
    key = args.private_key.resolve(strict=True)
    require(key.is_file() and key.stat().st_uid == os.getuid() and not key.stat().st_mode & 0o077
            and common.REPO not in key.parents, "Invalid private recovery key.")
    require(list_bucket(args) == {}, "Recovery bucket is not empty.")
    stage = Path(tempfile.mkdtemp(prefix=".incomplete-r2-restore-", dir=scratch_root))
    try:
        plain = stage / "verified.tar"
        with plain.open("xb") as out:
            result = subprocess.run(["openssl", "cms", "-decrypt", "-binary", "-inform", "DER",
                                     "-in", str(archive), "-recip", str(args.recipient_cert),
                                     "-inkey", str(key)], stdout=out, stderr=subprocess.DEVNULL)
        require(result.returncode == 0 and plain.stat().st_size > 0, "R2 archive authentication failed.")
        with plain.open("rb") as stream:
            inner = read_tar(stream, meta)
        source = (inner.get("endpoint"), inner.get("bucket"))
        validate_bucket(*source)
        require((args.endpoint, args.bucket) != source,
                "Restore must target a distinct recovery bucket.")
        catalog = inner["catalog"]
        verified_etags = {}
        with tarfile.open(plain, mode="r:") as tar:
            require(tar.next().name == "manifest.json", "Invalid recovery archive.")
            for index, row in enumerate(catalog["objects"]):
                entry, object_path = tar.next(), stage / "object.tmp"
                require(entry is not None and entry.isfile() and entry.name == member_name(index)
                        and entry.size == row["byte_size"], "Missing recovery object.")
                h = hashlib.sha256()
                try:
                    with tar.extractfile(entry) as src, object_path.open("xb") as dst:
                        for chunk in iter(lambda: src.read(1024 * 1024), b""):
                            h.update(chunk); dst.write(chunk)
                    require(h.hexdigest() == row["sha256"], "Recovery object hash mismatch.")
                    uploaded = aws(args, "put-object", "--key", row["object_key"],
                                   "--if-none-match", "*", "--body", str(object_path),
                        "--content-type", row["content_type"], "--metadata", "sha256=" + row["sha256"])
                    etag = uploaded.get("ETag")
                    require(isinstance(etag, str) and etag, "Missing recovery object ETag.")
                    object_path.unlink()
                    download(args, row, (row["byte_size"], etag), object_path)
                    verified_etags[row["object_key"]] = etag
                finally:
                    object_path.unlink(missing_ok=True)
        final_listing = list_bucket(args)
        reconcile(catalog, final_listing)
        require(all(final_listing[key][1] == etag for key, etag in verified_etags.items()),
                "Recovery objects changed after verification.")
    finally:
        shutil.rmtree(stage, ignore_errors=True)
    print("R2 recovery bucket populated and verified; source bucket was not modified.")

def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    make, check, recover = sub.add_parser("create"), sub.add_parser("verify"), sub.add_parser("restore")
    for p in (make, check, recover):
        p.add_argument("--recipient-cert", required=True, type=Path)
        p.add_argument("--recipient-sha256", required=True)
    make.add_argument("--directory", required=True)
    make.add_argument("--endpoint", required=True)
    make.add_argument("--bucket", required=True)
    make.add_argument("--maintenance-window-confirmed", action="store_true")
    make.add_argument("--encrypted-scratch-confirmed", action="store_true")
    check.add_argument("--backup", required=True)
    check.add_argument("--private-key", required=True, type=Path)
    recover.add_argument("--backup", required=True)
    recover.add_argument("--private-key", required=True, type=Path)
    recover.add_argument("--scratch-directory", required=True)
    recover.add_argument("--endpoint", required=True)
    recover.add_argument("--bucket", required=True)
    recover.add_argument("--recovery-target-empty-confirmed", action="store_true")
    recover.add_argument("--encrypted-scratch-confirmed", action="store_true")
    args = parser.parse_args()
    try:
        {"create": create, "verify": verify, "restore": restore}[args.command](args)
    except (ValueError, TypeError, KeyError, OSError, subprocess.SubprocessError, tarfile.TarError) as exc:
        # Never expose object keys, credentials, provider output or catalog records.
        parser.exit(1, f"R2 backup failed ({type(exc).__name__}). See operator checklist.\n")


if __name__ == "__main__":
    main()
