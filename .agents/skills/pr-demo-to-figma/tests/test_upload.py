import hashlib
import importlib.util
import json
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch, MagicMock

spec=importlib.util.spec_from_file_location('upload_images',Path(__file__).parents[1]/'scripts/upload-images.py')
uploads=importlib.util.module_from_spec(spec);spec.loader.exec_module(uploads)

class UploadTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name)
        # Transport tests only; handoff.py separately tests actual PNG decoding.
        data=b'\x89PNG\r\n\x1a\n'+struct.pack('>I',13)+b'IHDR'+struct.pack('>II',1200,800)+b'\x00'*9
        p=self.root/'one.png';p.write_bytes(data)
        self.job={'id':'one','path':str(p),'width':1200,'height':800,'sourceSha256':hashlib.sha256(data).hexdigest(),'targetNodeId':'target','previousHash':None}
        self.urls={'uploads':[{'submitUrl':'https://upload.example/signed-secret'}]}
    def response(self):
        response=MagicMock();response.status=200;response.read.return_value=b'{"imageHash":"pixels","placedOnNodeId":"placed"}'
        response.__enter__.return_value=response;return response
    def test_upload_receipt_omits_signed_url_and_preserves_source_target_mapping(self):
        opener=MagicMock();opener.open.return_value=self.response()
        with patch.object(uploads.urllib.request,'build_opener',return_value=opener):
            result=uploads.upload([self.job],self.urls,self.root/'result.json')
        image=result['images'][0];self.assertTrue(image['ok']);self.assertEqual(image['targetNodeId'],'target');self.assertEqual(image['hash'],'pixels')
        self.assertNotIn('signed-secret',(self.root/'result.json').read_text());self.assertEqual(opener.open.call_count,1)
    def test_hash_preflight_checks_entire_batch_before_network(self):
        bad={**self.job,'id':'two','sourceSha256':'b'*64}
        with patch.object(uploads.urllib.request,'build_opener') as opener:
            with self.assertRaisesRegex(ValueError,'hash changed'):
                uploads.upload([self.job,bad],{'uploads':self.urls['uploads']*2},self.root/'result.json')
            opener.assert_not_called()
    def test_network_failure_is_recorded_without_retry_or_url_disclosure(self):
        opener=MagicMock();opener.open.side_effect=TimeoutError('https://upload.example/signed-secret')
        with patch.object(uploads.urllib.request,'build_opener',return_value=opener):
            result=uploads.upload([self.job],self.urls,self.root/'result.json')
        self.assertFalse(result['images'][0]['ok']);self.assertEqual(opener.open.call_count,1);self.assertNotIn('signed-secret',json.dumps(result))
    def test_existing_results_are_not_overwritten_or_retried(self):
        p=self.root/'result.json';p.write_text('existing receipt')
        with patch.object(uploads,'upload_one') as send:
            with self.assertRaises(FileExistsError):uploads.upload([self.job],self.urls,p)
            send.assert_not_called()
        self.assertEqual(p.read_text(),'existing receipt')
    def test_urls_require_explicit_import_order_and_https(self):
        for urls in [{'uploads':[]},{'uploads':[{'submitUrl':'http://bad.example'}]}, {'uploads':[{'submitUrl':'https://upload.example','targetNodeId':'nested'}]}]:
            with self.subTest(urls=urls),self.assertRaises(ValueError):uploads.upload([self.job],urls,self.root/'result.json')
    def test_plan_refuses_wrong_source_or_unknown_ids(self):
        bundle={'screenshots':[{'id':'one','path':self.job['path'],'width':1200,'height':800,'sha256':self.job['sourceSha256']}]}
        inspection={'screenshots':[{'id':'one','nodeId':'target','sourceSha256':self.job['sourceSha256'],'hash':None}],'errors':[]}
        self.assertEqual(uploads.jobs_from(bundle,inspection)[0]['targetNodeId'],'target')
        inspection['screenshots'][0]['sourceSha256']='x'
        with self.assertRaisesRegex(ValueError,'mapping'):uploads.jobs_from(bundle,inspection)

class ReuseTests(unittest.TestCase):
    setUp = UploadTests.setUp

    def matching(self):
        asset = {'id':'one','path':self.job['path'],'width':1200,'height':800,'sha256':self.job['sourceSha256']}
        live = {'id':'one','nodeId':'target','sourceSha256':asset['sha256'],'hash':'pixels','status':'imported',
                'confirmedSourceSha256':asset['sha256'],'confirmedHash':'pixels','width':1200,'height':800}
        return {'screenshots':[asset]}, {'screenshots':[live],'errors':[]}

    def test_confirmed_live_match_needs_zero_uploads_and_force_can_reimport(self):
        bundle, live = self.matching()
        plan = uploads.upload_plan(bundle, live)
        self.assertEqual(plan['counts'], {'upload':0,'reused':1})
        self.assertEqual(plan['jobs'], [])
        self.assertEqual(uploads.upload_plan(bundle,live,force=True)['counts'], {'upload':1,'reused':0})

    def test_changed_live_paint_or_unconfirmed_source_never_reuses_a_fill(self):
        bundle, live = self.matching()
        for field,value in [('hash','changed'),('confirmedSourceSha256','old'),('confirmedHash','old'),('status','pending'),('width',100)]:
            with self.subTest(field=field):
                original=live['screenshots'][0][field];live['screenshots'][0][field]=value
                self.assertEqual(uploads.upload_plan(bundle,live)['counts'],{'upload':1,'reused':0})
                live['screenshots'][0][field]=original
        live['errors']=['target missing']
        with self.assertRaisesRegex(ValueError,'inspection errors'):uploads.upload_plan(bundle,live)

    def test_corrupt_local_png_cannot_be_hidden_by_a_confirmed_figma_fill(self):
        bundle, live = self.matching();Path(self.job['path']).write_bytes(b'corrupt')
        with self.assertRaisesRegex(ValueError,'hash changed'):uploads.upload_plan(bundle,live)


class ReceiptRecoveryTests(unittest.TestCase):
    setUp = UploadTests.setUp

    def test_a_disk_full_snapshot_preserves_the_last_complete_receipt(self):
        try:
            import resource
            import signal
        except ImportError:
            self.skipTest('POSIX file-size limits required for this fault injection')
        output = self.root / 'results.json'
        previous = {}
        completed = uploads.concurrent.futures.as_completed
        original_limit = resource.getrlimit(resource.RLIMIT_FSIZE)
        original_handler = signal.getsignal(signal.SIGXFSZ)
        def failing_disk(futures):
            for index, future in enumerate(completed(futures)):
                if index == 1:
                    previous['bytes'] = output.read_bytes()
                    self.assertEqual(len(json.loads(previous['bytes'])['images']), 1)
                    signal.signal(signal.SIGXFSZ, signal.SIG_IGN)
                    resource.setrlimit(resource.RLIMIT_FSIZE, (len(previous['bytes']) + 1, original_limit[1]))
                yield future
        def success(job, url, data):
            return {**{k:v for k,v in job.items() if k!='path'}, 'ok':True, 'hash':'pixels', 'placedOnNodeId':job['id']}
        try:
            with patch.object(uploads, 'upload_one', side_effect=success), patch.object(uploads.concurrent.futures, 'as_completed', side_effect=failing_disk):
                with self.assertRaises(OSError):
                    uploads.upload([self.job, {**self.job, 'id':'two'}], {'uploads': self.urls['uploads']*2}, output, workers=1)
        finally:
            resource.setrlimit(resource.RLIMIT_FSIZE, original_limit)
            signal.signal(signal.SIGXFSZ, original_handler)
        self.assertEqual(output.read_bytes(), previous['bytes'])
        self.assertEqual(list(self.root.glob('*.tmp')), [])


if __name__ == '__main__':
    unittest.main()
