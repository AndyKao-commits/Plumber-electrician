#!/usr/bin/env python3
"""Operator-only logical backup. No deployment, production restore, or cloud upload."""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import uuid

SCHEMAS = ("public", "private", "workspace_private", "r2_private",
           "auth", "storage", "supabase_migrations")
FORMAT = "engineering-manager-postgres17-cms-gcm-v1"
ARCHIVE = "database.pgdump.cms"
MANIFEST = "manifest.json"
REPO = Path(__file__).resolve().parents[1]


def fail(message):
    raise ValueError(message)


def sha256(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def private_dir(path):
    p = Path(path).resolve(strict=True)
    info = p.stat()
    if not p.is_dir() or info.st_uid != os.getuid() or info.st_mode & 0o077:
        fail("Backup directory must be owned by the operator and mode 0700.")
    if p == REPO or REPO in p.parents:
        fail("Backup directory must be outside the repository.")
    return p


def certificate_der(path):
    return subprocess.check_output(
        ["openssl", "x509", "-in", str(path), "-outform", "DER"],
        stderr=subprocess.DEVNULL)


def validated_certificate(path, fingerprint):
    if not re.fullmatch(r"[a-fA-F0-9]{64}", fingerprint):
        fail("A full, independently verified SHA-256 recipient certificate fingerprint is required.")
    der = certificate_der(path)
    if hashlib.sha256(der).hexdigest() != fingerprint.lower():
        fail("Recipient certificate fingerprint mismatch.")
    # Canonical PEM contains only the exact pinned certificate; do not allow
    # an appended second recipient or a secret key to reach the encryptor.
    return subprocess.check_output(
        ["openssl", "x509", "-inform", "DER", "-outform", "PEM"],
        input=der, stderr=subprocess.DEVNULL)


def db_env():
    env = os.environ.copy()
    # Require explicit libpq connection fields, not arbitrary conninfo/URI
    # or a service alias which could silently select another database.
    for field, pattern in (("PGHOST", r"[A-Za-z0-9.-]+"),
                           ("PGPORT", r"[0-9]{1,5}"),
                           ("PGUSER", r"[A-Za-z0-9_.-]+"),
                           ("PGDATABASE", r"[A-Za-z0-9_]+")):
        if not re.fullmatch(pattern, env.get(field, "")):
            fail(f"Explicit {field} is required (not a URI).")
    if not 1 <= int(env["PGPORT"]) <= 65535:
        fail("Invalid PGPORT.")
    if env["PGHOST"] not in ("127.0.0.1", "localhost") and env.get("PGSSLMODE") != "verify-full":
        fail("Non-loopback database backups require PGSSLMODE=verify-full and a trusted CA.")
    for key in ("PGSERVICE", "PGSERVICEFILE", "PGHOSTADDR"):
        env.pop(key, None)
    env["PGOPTIONS"] = "-c default_transaction_read_only=on"
    env["PGAPPNAME"] = "engineering-manager-logical-backup"
    return env


def fsync(path):
    with path.open("rb") as f:
        os.fsync(f.fileno())


def fsync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def create(args, *, announce=True):
    root = private_dir(args.directory)
    pem = validated_certificate(args.recipient_cert, args.recipient_sha256)
    env = db_env()
    version = subprocess.check_output(["pg_dump", "--version"], env=env, text=True).strip()
    if not re.match(r"pg_dump \(PostgreSQL\) 17(?:\.|\s|$)", version):
        fail("Use PostgreSQL 17 pg_dump for the verified project database major version.")
    stage = Path(tempfile.mkdtemp(prefix=".incomplete-", dir=root))
    try:
        cert = stage / "recipient.pem"
        cert.write_bytes(pem)
        archive = stage / ARCHIVE
        # Single custom-format dump: one consistent DB snapshot across the
        # seven schemas. Preserve default ownership, ACL, RLS and definitions.
        # No plaintext dump on disk. No credentials or pg_dump SQL in logs.
        cmd = ["pg_dump", "--format=custom", "--no-password", "--strict-names"]
        cmd += [f"--schema={name}" for name in SCHEMAS]
        with archive.open("xb") as out:
            with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env) as dump:
                try:
                    encrypted = subprocess.run(
                        ["openssl", "cms", "-encrypt", "-aes-256-gcm", "-binary",
                         "-stream", "-outform", "DER", str(cert)], stdin=dump.stdout,
                        stdout=out, stderr=subprocess.DEVNULL, check=False)
                finally:
                    dump.stdout.close()
                if dump.wait() or encrypted.returncode:
                    fail("Database dump or authenticated encryption failed; no completed backup published.")
        cert.unlink()
        if archive.stat().st_size == 0:
            fail("Empty encrypted archive.")
        now = dt.datetime.now(dt.timezone.utc)
        manifest = {
            "format": FORMAT, "created_at": now.isoformat(),
            "schemas": list(SCHEMAS), "pg_dump_version": version,
            "source_host": env["PGHOST"], "source_port": int(env["PGPORT"]),
            "source_database": env["PGDATABASE"],
            "recipient_certificate_sha256": args.recipient_sha256.lower(),
            "encrypted_bytes": archive.stat().st_size,
            "encrypted_sha256": sha256(archive),
        }
        (stage / MANIFEST).write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        fsync(archive)
        fsync(stage / MANIFEST)
        fsync_directory(stage)
        result = root / f"db-{now:%Y%m%dT%H%M%SZ}-{uuid.uuid4().hex}"
        stage.rename(result)
        fsync_directory(root)
        if announce:
            print(result)
        return result
    finally:
        if stage.exists():
            shutil.rmtree(stage)


def verify(args):
    folder = private_dir(args.backup)
    archive, meta = folder / ARCHIVE, folder / MANIFEST
    for p in (archive, meta):
        if not p.is_file() or p.is_symlink() or stat.S_IMODE(p.stat().st_mode) & 0o077:
            fail("Missing, linked, or non-private backup component.")
    manifest = json.loads(meta.read_text(encoding="utf-8"))
    if (manifest.get("format") != FORMAT or manifest.get("schemas") != list(SCHEMAS)
            or manifest.get("recipient_certificate_sha256") != args.recipient_sha256.lower()
            or manifest.get("encrypted_bytes") != archive.stat().st_size
            or manifest.get("encrypted_sha256") != sha256(archive)):
        fail("Backup manifest or encrypted archive integrity mismatch.")
    validated_certificate(args.recipient_cert, args.recipient_sha256)
    key = args.private_key.resolve(strict=True)
    if (key == REPO or REPO in key.parents or not key.is_file()
            or key.stat().st_uid != os.getuid() or key.stat().st_mode & 0o077):
        fail("Private key must be operator-owned, mode 0600, outside the repository.")
    # Verify AEAD authentication through the END of the ciphertext, without
    # exposing plaintext or piping unverified bytes into a database restore.
    subprocess.run(["openssl", "cms", "-decrypt", "-binary", "-inform", "DER",
                    "-in", str(archive), "-recip", str(args.recipient_cert),
                    "-inkey", str(key), "-out", os.devnull], check=True)
    print("Encrypted database archive authenticated; isolated restoration still required.")


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    make = sub.add_parser("create")
    make.add_argument("--directory", required=True)
    check = sub.add_parser("verify")
    check.add_argument("--backup", required=True)
    check.add_argument("--private-key", required=True, type=Path)
    for p in (make, check):
        p.add_argument("--recipient-cert", required=True, type=Path)
        p.add_argument("--recipient-sha256", required=True)
    args = parser.parse_args()
    try:
        (create if args.command == "create" else verify)(args)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        # Do not print command lines, database errors, or unexpected file data.
        parser.exit(1, f"Backup failed: {exc if type(exc) is ValueError else type(exc).__name__}\n")


if __name__ == "__main__":
    main()
