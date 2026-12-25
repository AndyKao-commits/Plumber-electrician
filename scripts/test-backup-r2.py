#!/usr/bin/env python3
"""Synthetic CLI/catalog contracts plus real OpenSSL encryption; no live R2."""
import contextlib
import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("backup_r2", Path(__file__).with_name("backup-r2.py"))
r2 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r2)
ID = "11111111-1111-4111-8111-111111111111"
KEY = f"{ID}/{ID}/r2/{ID}"
DATA = b"synthetic-photo-only"
DIGEST = hashlib.sha256(DATA).hexdigest()
CAT = {"mode": "r2", "unresolved": 0, "legacy_storage": 0, "other_storage": 1,
       "objects": [{"object_key": KEY, "byte_size": len(DATA), "sha256": DIGEST,
                    "content_type": "image/jpeg", "revision": "1"}]}
LIST = {KEY: (len(DATA), '"etag"', "2026-01-01T00:00:00Z")}


class R2BackupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.out = root / "out"
        self.out.mkdir(mode=0o700)
        self.cert, self.key = root / "cert.pem", root / "private.pem"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-keyout", str(self.key), "-out", str(self.cert),
                        "-subj", "/CN=synthetic-r2", "-days", "1"],
                       check=True, capture_output=True)
        der = r2.common.certificate_der(self.cert)
        self.args = SimpleNamespace(directory=self.out, recipient_cert=self.cert,
                                    recipient_sha256=hashlib.sha256(der).hexdigest(),
                                    private_key=self.key, endpoint="https://"+"a"*32+".r2.cloudflarestorage.com",
                                    bucket="test-bucket", encrypted_scratch_confirmed=True,
                                    maintenance_window_confirmed=True)
        old = os.umask(0o077)
        self.addCleanup(os.umask, old)

    def create(self, catalogs=None, listings=None, content=DATA, etag='"etag"'):
        def aws(_, action, *params):
            self.assertEqual(action, "get-object")
            self.assertEqual(params[:-1], ("--key", KEY, "--if-match", '"etag"'))
            Path(params[-1]).write_bytes(content)
            return {"ETag": etag, "ContentLength": len(content)}
        with patch.object(r2, "read_catalog", side_effect=catalogs or [CAT, CAT]), \
             patch.object(r2, "list_bucket", side_effect=listings or [LIST, LIST]), \
             patch.object(r2, "aws", side_effect=aws), contextlib.redirect_stdout(io.StringIO()):
            r2.create(self.args)
        return next(self.out.iterdir())

    def test_full_encrypted_archive_and_rehashed_tamper(self):
        folder = self.create()
        self.args.backup = folder
        self.assertEqual(set(p.name for p in folder.iterdir()), {"r2.tar.cms", "manifest.json"})
        archive = folder / r2.ARCHIVE
        data = archive.read_bytes()
        self.assertNotIn(DATA, data)
        self.assertNotIn(KEY.encode(), data)
        self.assertNotIn(KEY, (folder / "manifest.json").read_text())
        r2.verify(self.args)
        data = bytearray(data)
        data[-25] ^= 1
        archive.write_bytes(data)
        meta = folder / "manifest.json"
        value = json.loads(meta.read_text())
        value["encrypted_sha256"] = hashlib.sha256(data).hexdigest()
        meta.write_text(json.dumps(value))
        with self.assertRaises((ValueError, OSError, subprocess.SubprocessError, r2.tarfile.TarError)):
            r2.verify(self.args)

    def test_catalog_rejects_nonfinal_or_unresolved_and_duplicate(self):
        for field, value in [("mode", "migrating"), ("unresolved", 1), ("legacy_storage", 1),
                             ("objects", CAT["objects"]*2)]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                r2.inventory(dict(CAT, **{field: value}))
        bad = copy.deepcopy(CAT)
        bad["objects"][0]["object_key"] = "../secret"
        with self.assertRaises(ValueError):
            r2.inventory(bad)

    def test_pagination_and_repeated_token(self):
        row = dict(Key=KEY, Size=len(DATA), ETag='"etag"', LastModified=LIST[KEY][2])
        page = {"IsTruncated": True, "NextContinuationToken": "next", "Contents": [row]}
        with patch.object(r2, "aws", side_effect=[page, {"IsTruncated": False}]) as api:
            self.assertEqual(r2.list_bucket(self.args), LIST)
            self.assertEqual(api.call_args.args[2:], ("--continuation-token", "next"))
        with patch.object(r2, "aws", side_effect=[page, {"IsTruncated": True, "NextContinuationToken": "next"}]):
            with self.assertRaises(ValueError):
                r2.list_bucket(self.args)

    def test_missing_untracked_size_and_changed_inventory_fail_closed(self):
        for listing in ({}, {**LIST, "untracked": (1, "etag", "date")},
                        {KEY: (1, "etag", "date")}):
            with self.subTest(listing=listing), self.assertRaises(ValueError):
                self.create(listings=[listing])
        with self.assertRaises(ValueError):
            self.create(catalogs=[CAT, dict(CAT, other_storage=2)])
        with self.assertRaises(ValueError):
            self.create(listings=[LIST, {KEY: (len(DATA), '"new"', "new")}])
        self.assertEqual(list(self.out.iterdir()), [])

    def test_failed_hash_or_etag_and_unconfirmed_scratch_publish_nothing(self):
        with self.assertRaises(ValueError):
            self.create(content=b"x"*len(DATA))
        with self.assertRaises(ValueError):
            self.create(etag='"different"')
        self.args.encrypted_scratch_confirmed = False
        with self.assertRaises(ValueError):
            self.create()
        self.assertEqual(list(self.out.iterdir()), [])


    def test_restore_rejects_authenticated_archive_without_source_bucket(self):
        write_manifest = r2.add_bytes

        def omit_source_bucket(tar, name, data):
            manifest = json.loads(data)
            del manifest["bucket"]
            write_manifest(tar, name, json.dumps(manifest).encode())

        with patch.object(r2, "add_bytes", side_effect=omit_source_bucket):
            self.args.backup = self.create()
        self.args.scratch_directory = self.out
        self.args.bucket = "recovery-bucket"
        self.args.recovery_target_empty_confirmed = True
        with patch.object(r2, "list_bucket", return_value={}), \
             patch.object(r2, "aws") as transport:
            with self.assertRaisesRegex(ValueError, "endpoint and bucket required"):
                r2.restore(self.args)
            transport.assert_not_called()

    def test_restore_requires_empty_distinct_bucket_and_verifies_upload(self):
        folder = self.create()
        self.args.backup, self.args.scratch_directory = folder, self.out
        self.args.bucket, self.args.recovery_target_empty_confirmed = "recovery-bucket", True
        uploaded = {}
        readback = DATA

        def api(args, action, *params):
            if action == "put-object":
                key = params[params.index("--key") + 1]
                self.assertEqual(params[params.index("--if-none-match") + 1], "*")
                uploaded[key] = Path(params[params.index("--body") + 1]).read_bytes()
                return {"ETag": '"restored"'}
            if action == "get-object":
                self.assertEqual(params[:-1], ("--key", KEY, "--if-match", '"restored"'))
                Path(params[-1]).write_bytes(readback)
                return {"ETag": '"restored"', "ContentLength": len(readback)}
            self.fail(action)
        restored = {KEY: (len(DATA), '"restored"', "2026-01-02T00:00:00Z")}
        with patch.object(r2, "list_bucket", side_effect=[{}, restored]), \
             patch.object(r2, "aws", side_effect=api), contextlib.redirect_stdout(io.StringIO()):
            r2.restore(self.args)
        self.assertEqual(uploaded, {KEY: DATA})
        replaced = {KEY: (len(DATA), '"replacement"', "2026-01-02T00:00:01Z")}
        with patch.object(r2, "list_bucket", side_effect=[{}, replaced]), \
             patch.object(r2, "aws", side_effect=api):
            with self.assertRaisesRegex(ValueError, "changed after verification"):
                r2.restore(self.args)
        readback = b"x" * len(DATA)
        with patch.object(r2, "list_bucket", return_value={}), patch.object(r2, "aws", side_effect=api):
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                r2.restore(self.args)
        self.assertFalse(any(p.name.startswith(".incomplete-r2-restore-") for p in self.out.iterdir()))
        self.args.bucket = "test-bucket"
        with patch.object(r2, "list_bucket", return_value={}):
            with self.assertRaises(ValueError): r2.restore(self.args)
        self.args.bucket = "recovery-bucket"
        with patch.object(r2, "list_bucket", return_value={"occupied": (1, "etag", "date")}):
            with self.assertRaises(ValueError): r2.restore(self.args)

if __name__ == "__main__":
    unittest.main()
