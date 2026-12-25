#!/usr/bin/env python3
"""Local CLI/crypto tests; actual pg_dump and pg_restore are exercised in CI."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("backup-database.py")


class BackupTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.out = self.root / "out"
        self.out.mkdir(mode=0o700)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        fake = self.bin / "pg_dump"
        fake.write_text("""#!/bin/sh
if [ "$1" = "--version" ]; then echo 'pg_dump (PostgreSQL) 17.12'; exit 0; fi
printf 'synthetic byte stream only, not a PostgreSQL dump'
test "${FAKE_FAILURE:-0}" = 0
""")
        fake.chmod(0o700)
        self.cert, self.key = self.root / "cert.pem", self.root / "key.pem"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-keyout", str(self.key), "-out", str(self.cert),
                        "-subj", "/CN=synthetic-backup-test", "-days", "1"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        der = subprocess.check_output(["openssl", "x509", "-in", str(self.cert), "-outform", "DER"])
        self.fingerprint = hashlib.sha256(der).hexdigest()
        self.env = dict(os.environ, PATH=str(self.bin) + os.pathsep + os.environ["PATH"],
                        PGHOST="127.0.0.1", PGPORT="5432", PGUSER="postgres", PGDATABASE="ci",
                        FAKE_FAILURE="0")

    def call(self, command, *args, **changes):
        return subprocess.run(["python3", str(SCRIPT), command, *map(str, args),
                               "--recipient-cert", str(self.cert),
                               "--recipient-sha256", self.fingerprint],
                              env=dict(self.env, **changes), capture_output=True, text=True)

    def test_encrypt_verify_and_reject_rehashed_tamper(self):
        result = self.call("create", "--directory", self.out)
        self.assertEqual(result.returncode, 0, result.stderr)
        folder = Path(result.stdout.strip())
        encrypted = folder / "database.pgdump.cms"
        self.assertNotIn(b"synthetic byte stream", encrypted.read_bytes())
        self.assertEqual(set(p.name for p in folder.iterdir()), {"database.pgdump.cms", "manifest.json"})
        self.assertEqual(self.call("verify", "--backup", folder, "--private-key", self.key).returncode, 0)
        data = bytearray(encrypted.read_bytes())
        data[len(data)//2] ^= 1
        encrypted.write_bytes(data)
        meta = folder / "manifest.json"
        v = json.loads(meta.read_text())
        v["encrypted_sha256"] = hashlib.sha256(data).hexdigest()
        meta.write_text(json.dumps(v))
        self.assertNotEqual(self.call("verify", "--backup", folder, "--private-key", self.key).returncode, 0)

    def test_partial_dump_is_not_published(self):
        result = self.call("create", "--directory", self.out, FAKE_FAILURE="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(list(self.out.iterdir()), [])

    def test_refuse_non_tls_remote_and_insecure_directory(self):
        self.assertNotEqual(self.call("create", "--directory", self.out, PGHOST="db.example.invalid", PGSSLMODE="disable").returncode, 0)
        self.out.chmod(0o755)
        self.assertNotEqual(self.call("create", "--directory", self.out).returncode, 0)
        self.assertEqual(list(self.out.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
