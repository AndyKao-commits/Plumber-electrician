"""Synthetic S3/DB contract and real crypto tests, not hosted Storage."""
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

spec=importlib.util.spec_from_file_location("storage_backup",Path(__file__).with_name("backup-storage.py"))
storage=importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage)
DATA=b"synthetic cover"
KEY="11111111-1111-4111-8111-111111111111/cover.jpg"
ETAG='"'+"a"*32+'"'
CAT={"buckets":[{"id":b,"public":False,"type":"STANDARD","versioning_status":"DISABLED"}
                for b in sorted(storage.BUCKETS)],
     "objects":[{"bucket":storage.COVERS,"key":KEY,"size":str(len(DATA)),"etag":ETAG,"type":"image/jpeg",
                 "revision":"1","updated_at":"2026-01-01T00:00:00Z","special":False}]}
LIST={storage.COVERS:{KEY:(len(DATA),ETAG,"date")},"site-photos":{}}


class StorageTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root=Path(self.tmp.name)
        self.out=root/"out"
        self.out.mkdir(mode=0o700)
        cert,key=root/"cert.pem",root/"private.pem"
        subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-keyout",str(key),
                        "-out",str(cert),"-subj","/CN=storage-synthetic","-days","1"],check=True,capture_output=True)
        self.args=SimpleNamespace(directory=self.out,recipient_cert=cert,private_key=key,
            recipient_sha256=hashlib.sha256(storage.common.certificate_der(cert)).hexdigest(),
            endpoint="https://"+"a"*20+".storage.supabase.co/storage/v1/s3",region="ap-northeast-1",
            maintenance_window_confirmed=True,encrypted_scratch_confirmed=True)
        self.addCleanup(os.umask,os.umask(0o077))

    def create(self,catalogs=None,listings=None,response_etag=ETAG):
        def aws(args,action,*params):
            self.assertEqual(action,"get-object")
            self.assertEqual(args.bucket,storage.COVERS)
            self.assertEqual(params[:-1],("--key",KEY,"--if-match",ETAG))
            Path(params[-1]).write_bytes(DATA)
            return {"ETag":response_etag,"ContentLength":len(DATA)}
        with patch.object(storage,"validate_source"),patch.object(storage,"read_catalog",side_effect=catalogs or [CAT,CAT]), \
             patch.object(storage,"listing",side_effect=listings or [LIST,LIST]),patch.object(storage,"aws",side_effect=aws), \
             contextlib.redirect_stdout(io.StringIO()):
            storage.create(self.args)
        return next(self.out.iterdir())

    def test_real_encryption_and_tamper(self):
        folder=self.create()
        self.args.backup=folder
        self.assertEqual({p.name for p in folder.iterdir()},{"manifest.json",storage.ARCHIVE})
        archive=folder/storage.ARCHIVE
        data=bytearray(archive.read_bytes())
        self.assertNotIn(DATA,data)
        self.assertNotIn(KEY.encode(),data)
        storage.verify(self.args)
        data[-25]^=1
        archive.write_bytes(data)
        meta=folder/"manifest.json"
        m=json.loads(meta.read_text());m["encrypted_sha256"]=hashlib.sha256(data).hexdigest()
        meta.write_text(json.dumps(m))
        with self.assertRaises((ValueError,OSError,subprocess.SubprocessError,storage.tarfile.TarError)):
            storage.verify(self.args)

    def test_catalog_scope(self):
        self.assertEqual(storage.inventory(CAT),CAT)
        for field,value in [("key","../x"),("special",True),("bucket","site-photos"),("size","200001"),("etag",None)]:
            with self.subTest(field=field),self.assertRaises(ValueError):
                c=copy.deepcopy(CAT);c["objects"][0][field]=value;storage.inventory(c)
        for field,value in [("public",True),("versioning_status","ENABLED")]:
            with self.subTest(field=field),self.assertRaises(ValueError):
                c=copy.deepcopy(CAT);c["buckets"][0][field]=value;storage.inventory(c)

    def test_physical_listing_and_etag_mismatch(self):
        def api(args,action,*params):
            if action=="list-buckets":
                return {"Buckets":[{"Name":b} for b in storage.BUCKETS]}
            self.assertEqual(action,"list-objects-v2")
            return {"IsTruncated":False,"Contents":[dict(Key=KEY,Size=len(DATA),ETag=ETAG,LastModified="date")]
                    if args.bucket==storage.COVERS else []}
        with patch.object(storage,"aws",side_effect=api):
            self.assertEqual(storage.listing(self.args,CAT),LIST)
            changed=copy.deepcopy(CAT);changed["objects"][0]["etag"]='"'+"b"*32+'"'
            with self.assertRaises(ValueError):
                storage.listing(self.args,changed)
        with patch.object(storage,"aws",return_value={"Buckets":[{"Name":"unknown"}]}),self.assertRaises(ValueError):
            storage.listing(self.args,CAT)

    def test_incomplete_changed_or_failed_download_not_published(self):
        with self.assertRaises(ValueError):
            self.create(catalogs=[CAT,dict(CAT,objects=[])])
        with self.assertRaises(ValueError):
            self.create(response_etag='"'+"b"*32+'"')
        self.assertEqual(list(self.out.iterdir()),[])

    def test_endpoint_project_binding(self):
        with patch.object(storage.common,"db_env",return_value={"PGHOST":"db."+"a"*20+".supabase.co","PGUSER":"postgres"}):
            storage.validate_source(self.args)
            self.args.endpoint="https://"+"b"*20+".storage.supabase.co/storage/v1/s3"
            with self.assertRaises(ValueError):
                storage.validate_source(self.args)


if __name__=="__main__":
    unittest.main()
