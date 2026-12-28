"""Coordinated backup contract; real CMS crypto with synthetic provider streams."""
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

spec=importlib.util.spec_from_file_location("backup_snapshot",Path(__file__).with_name("backup-snapshot.py"))
snap=importlib.util.module_from_spec(spec)
spec.loader.exec_module(snap)
ID="11111111-1111-4111-8111-111111111111"
RKEY=f"{ID}/{ID}/r2/{ID}"
SKEY=f"{ID}/cover.jpg"
DATA=b"synthetic-photo"
ETAG='"'+"a"*32+'"'
RC={"mode":"r2","unresolved":0,"legacy_storage":0,"other_storage":1,"objects":[
    {"object_key":RKEY,"byte_size":len(DATA),"sha256":hashlib.sha256(DATA).hexdigest(),
     "content_type":"image/jpeg","revision":"1"}]}
SC={"buckets":[{"id":b,"public":False,"type":"STANDARD","versioning_status":"DISABLED"}
               for b in sorted(snap.storage.BUCKETS)],
    "objects":[{"bucket":snap.storage.COVERS,"key":SKEY,"size":str(len(DATA)),"etag":ETAG,
                "type":"image/jpeg","revision":"1","updated_at":"date","special":False}]}
RL={RKEY:(len(DATA),ETAG,"date")}
SL={snap.storage.COVERS:{SKEY:(len(DATA),ETAG,"date")},"site-photos":{}}


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.root=Path(t.name)
        self.out=self.root/"out"
        self.out.mkdir(mode=0o700)
        cert,key=self.root/"cert.pem",self.root/"private.pem"
        subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-keyout",str(key),
                        "-out",str(cert),"-subj","/CN=snapshot-synthetic","-days","1"],check=True,capture_output=True)
        self.args=SimpleNamespace(directory=self.out,recipient_cert=cert,private_key=key,
            recipient_sha256=hashlib.sha256(snap.db.certificate_der(cert)).hexdigest(),
            r2_endpoint="https://"+"a"*32+".r2.cloudflarestorage.com",r2_bucket="test-bucket",r2_profile="r2-test",
            storage_endpoint="https://"+"b"*20+".storage.supabase.co/storage/v1/s3",
            storage_region="ap-northeast-1",storage_profile="storage-test",
            maintenance_window_confirmed=True,encrypted_scratch_confirmed=True)
        mockbin=self.root/"bin";mockbin.mkdir()
        dump=mockbin/"pg_dump"
        dump.write_text("#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 'pg_dump (PostgreSQL) 17.12'; exit 0; fi\nprintf synthetic-dump\n")
        dump.chmod(0o700)
        env=dict(PATH=str(mockbin)+os.pathsep+os.environ["PATH"],PGHOST="db."+"b"*20+".supabase.co",
                 PGPORT="5432",PGUSER="postgres",PGDATABASE="postgres",PGSSLMODE="verify-full")
        self.env=patch.dict(os.environ,env)
        self.env.start();self.addCleanup(self.env.stop)
        self.addCleanup(os.umask,os.umask(0o077))

    def create(self,catalogs=None,inner_r2=None):
        def list_r2(_):
            self.assertEqual(os.environ["AWS_PROFILE"],self.args.r2_profile)
            return RL
        def list_storage(args,catalog):
            self.assertEqual(os.environ["AWS_PROFILE"],self.args.storage_profile)
            return SL
        def download(args,row,listed,path):
            self.assertEqual(os.environ["AWS_PROFILE"],self.args.r2_profile)
            path.write_bytes(DATA)
        def storage_aws(args,action,*params):
            self.assertEqual(os.environ["AWS_PROFILE"],self.args.storage_profile)
            self.assertEqual(action,"get-object")
            Path(params[-1]).write_bytes(DATA)
            return {"ETag":ETAG,"ContentLength":len(DATA)}
        with patch.object(snap,"catalogs",side_effect=catalogs or [(RC,SC),(RC,SC)]), \
             patch.object(snap.r2,"read_catalog",side_effect=inner_r2 or [RC,RC]), \
             patch.object(snap.storage,"read_catalog",return_value=SC), \
             patch.object(snap.r2,"list_bucket",side_effect=list_r2), \
             patch.object(snap.storage,"listing",side_effect=list_storage), \
             patch.object(snap.r2,"download",side_effect=download), \
             patch.object(snap.storage,"aws",side_effect=storage_aws),contextlib.redirect_stdout(io.StringIO()):
            return snap.create(self.args)

    def test_full_snapshot_and_manifest_pin(self):
        folder,fingerprint=self.create()
        self.args.backup=folder;self.args.manifest_sha256=fingerprint
        self.assertEqual({p.name for p in folder.iterdir()},{"snapshot.json","database","r2","storage"})
        self.assertNotIn(RKEY,(folder/snap.INDEX).read_text())
        snap.verify(self.args)
        index=json.loads((folder/snap.INDEX).read_text())
        index["snapshot_id"]="changed"
        (folder/snap.INDEX).write_text(json.dumps(index))
        with self.assertRaises(ValueError):
            snap.verify(self.args)

    def test_component_substitution_rejected(self):
        folder,fingerprint=self.create()
        self.args.backup=folder;self.args.manifest_sha256=fingerprint
        meta=folder/"r2"/"manifest.json"
        obj=json.loads(meta.read_text());obj["objects"]=0;meta.write_text(json.dumps(obj))
        with self.assertRaises(ValueError):
            snap.verify(self.args)

    def test_guard_changed_between_components_or_after_no_publication(self):
        changed=copy.deepcopy(RC);changed["objects"][0]["revision"]="changed"
        with self.assertRaises(ValueError):
            self.create(inner_r2=[changed])
        self.assertEqual(list(self.out.iterdir()),[])
        with self.assertRaises(ValueError):
            self.create(catalogs=[(RC,SC),(changed,SC)])
        self.assertEqual(list(self.out.iterdir()),[])

    def test_profile_separation_and_ambient_credential_guard(self):
        self.args.storage_profile=self.args.r2_profile
        with self.assertRaises(ValueError):
            self.create()
        self.args.storage_profile="storage-test"
        with patch.dict(os.environ,{"AWS_ACCESS_KEY_ID":"synthetic"}),self.assertRaises(ValueError):
            self.create()
        self.assertEqual(list(self.out.iterdir()),[])

    def test_catalog_mismatch_rejected(self):
        c=copy.deepcopy(RC);c["other_storage"]=0
        with patch.object(snap.subprocess,"check_output",return_value=json.dumps({"r2":c,"storage":SC}).encode()):
            with self.assertRaises(ValueError):
                snap.catalogs()


if __name__=="__main__":
    unittest.main()
