"""Portable integration tests. No personal recordings or network required."""
import copy
import hashlib
import json
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'handoff.py'


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'ffmpeg/ffprobe required')
class HandoffTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = tempfile.TemporaryDirectory()
        cls.video = Path(cls.fixture.name) / 'fixture.mp4'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                        'color=c=blue:s=64x48:r=10:d=2', '-pix_fmt', 'yuv420p',
                        str(cls.video)], check=True)

    @classmethod
    def tearDownClass(cls):
        cls.fixture.cleanup()

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.plan = {
            'schemaVersion': 1,
            'review': {'id': 'example-feature', 'title': 'Example feature',
                       'overview': 'Choose an option and save the result.'},
            'requiredStates': ['opening', 'result'],
            'recordings': [{'id': 'flow', 'label': 'Save flow', 'video': str(self.video),
                            'uiVersion': 'test-version', 'framing': 'composed',
                            'crop': [8, 4, 48, 40], 'cropEvidence': 'Measured fixture region',
                            'frames': [{'id': 'opening', 'label': 'Opening', 'seconds': 0.1,
                                        'states': ['opening']},
                                       {'id': 'result', 'label': 'Result', 'seconds': 1.5,
                                        'states': ['result']}]}]}

    def run_cli(self, *args):
        return subprocess.run([sys.executable, str(SCRIPT), *map(str, args)],
                              text=True, capture_output=True)

    def prepare(self, plan=None):
        path = self.root / 'plan.json'
        path.write_text(json.dumps(plan or self.plan))
        return self.run_cli('prepare', '--plan', path, '--output-dir', self.root / 'bundle')

    def bundle(self):
        return json.loads((self.root / 'bundle' / 'review.json').read_text())

    def test_real_bytes_dimensions_provenance_and_verification(self):
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        bundle = self.bundle()
        clip = bundle['recordings'][0]
        screen = bundle['screenshots'][0]
        self.assertEqual(Path(clip['path']).read_bytes(), self.video.read_bytes())
        self.assertEqual((clip['width'], clip['height']), (64, 48))
        self.assertEqual((screen['width'], screen['height']), (48, 40))
        self.assertEqual(screen['sourceRecordingId'], 'flow')
        self.assertEqual(screen['crop'], [8, 4, 48, 40])
        self.assertEqual(bundle['coverage']['missing'], [])
        checked = self.run_cli('verify', '--bundle', self.root / 'bundle' / 'review.json')
        self.assertEqual(checked.returncode, 0, checked.stderr)
        Path(screen['path']).write_bytes(b'changed')
        checked = self.run_cli('verify', '--bundle', self.root / 'bundle' / 'review.json')
        self.assertNotEqual(checked.returncode, 0)
        self.assertIn('hash', checked.stderr.lower())

    def test_composed_recording_requires_measured_crop(self):
        del self.plan['recordings'][0]['crop']
        result = self.prepare()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('crop', result.stderr.lower())
        self.assertFalse((self.root / 'bundle').exists())

    def test_out_of_bounds_crop_and_bad_timestamp_leave_no_bundle(self):
        for changes in ({'crop': [0, 0, 100, 40]}, {'frames': [
                {'id': 'opening', 'label': 'Too late', 'seconds': 10, 'states': ['opening', 'result']}]}):
            with self.subTest(changes=changes):
                plan = copy.deepcopy(self.plan)
                plan['recordings'][0].update(changes)
                result = self.prepare(plan)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse((self.root / 'bundle').exists())

    def test_manifest_hash_is_checked(self):
        manifest = self.root / 'recording.json'
        manifest.write_text(json.dumps({'mp4': str(self.video), 'sha256': '0' * 64,
                                        'metadata': {'width': 64, 'height': 48, 'durationSeconds': 2}}))
        self.plan['recordings'][0]['manifest'] = str(manifest)
        del self.plan['recordings'][0]['video']
        result = self.prepare()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('hash', result.stderr.lower())

    def test_missing_state_requires_explicit_gap(self):
        self.plan['requiredStates'].append('unrecorded-dialog')
        result = self.prepare()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('unrecorded-dialog', result.stderr)
        self.plan['gaps'] = [{'id': 'unrecorded-dialog', 'reason': 'Not shown in supplied media'}]
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.bundle()['coverage']['gaps'], self.plan['gaps'])

    def test_multiple_clips_and_versions(self):
        second = copy.deepcopy(self.plan['recordings'][0])
        second.update(id='alternative', label='Alternative flow', frames=[])
        self.plan['recordings'].append(second)
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(self.bundle()['recordings']), 2)
        shutil.rmtree(self.root / 'bundle')
        second['uiVersion'] = 'different-version'
        result = self.prepare()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('version', result.stderr.lower())
        second['role'] = 'before'
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_refuses_overwrite_and_unsafe_or_duplicate_ids(self):
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        original = (self.root / 'bundle' / 'review.json').read_bytes()
        self.assertNotEqual(self.prepare().returncode, 0)
        self.assertEqual((self.root / 'bundle' / 'review.json').read_bytes(), original)
        shutil.rmtree(self.root / 'bundle')
        for identifier in ('../escape', 'opening'):
            self.plan['recordings'][0]['frames'][1]['id'] = identifier
            result = self.prepare()
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse((self.root / 'bundle').exists())

    def test_source_only_png_and_unknown_version_warning(self):
        self.assertEqual(self.prepare().returncode, 0)
        source = self.root / 'source.png'
        shutil.copyfile(self.bundle()['screenshots'][0]['path'], source)
        shutil.rmtree(self.root / 'bundle')
        self.plan['recordings'] = []
        self.plan['screenshots'] = [{'id': 'still', 'label': 'Supplied state', 'path': str(source),
                                     'states': ['opening', 'result']}]
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(self.bundle()['warnings'])
        self.assertEqual(len(self.bundle()['screenshots']), 1)

    def test_truncated_png_header_is_not_a_verified_screenshot(self):
        corrupt = self.root / 'truncated.png'
        corrupt.write_bytes(b'\x89PNG\r\n\x1a\n' + struct.pack('>I', 13) + b'IHDR' + struct.pack('>II', 640, 480))
        self.plan['recordings'] = []
        self.plan['screenshots'] = [{'id': 'still', 'label': 'Incomplete image', 'path': str(corrupt),
                                     'states': ['opening', 'result']}]
        result = self.prepare()
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / 'bundle').exists())

    def test_section_plan_survives_preparation_and_rejects_bad_membership(self):
        self.plan['sections'] = [
            {'id': 'start', 'title': 'Choose an option', 'overview': 'Review the choices.',
             'recordings': ['flow'], 'screenshots': ['opening'], 'columns': 2},
            {'id': 'finish', 'title': 'Saved result', 'recordings': [], 'screenshots': ['result']}
        ]
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.bundle()['sections'][0]['screenshots'], ['opening'])
        self.assertEqual(self.bundle()['sections'][1]['columns'], 3)
        damaged = self.bundle()
        damaged['sections'][0]['screenshots'] = ['unknown']
        (self.root / 'bundle' / 'review.json').write_text(json.dumps(damaged))
        checked = self.run_cli('verify', '--bundle', self.root / 'bundle' / 'review.json')
        self.assertNotEqual(checked.returncode, 0)
        self.assertIn('section', checked.stderr.lower())
        shutil.rmtree(self.root / 'bundle')
        for bad in ('unknown', 'opening'):
            self.plan['sections'][1]['screenshots'] = [bad]
            result = self.prepare()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('section', result.stderr.lower())
            self.assertFalse((self.root / 'bundle').exists())


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'ffmpeg/ffprobe required')
class CacheTests(unittest.TestCase):
    setUp = HandoffTests.setUp
    setUpClass = classmethod(HandoffTests.setUpClass.__func__)
    tearDownClass = classmethod(HandoffTests.tearDownClass.__func__)
    run_cli = HandoffTests.run_cli
    prepare = HandoffTests.prepare

    # Reuse the real media fixture without rerunning the parent's test methods.
    def cache_prepare(self, name, *, plan=None, extra=()):
        path = self.root / 'cache-plan.json'
        path.write_text(json.dumps(plan or self.plan))
        result = self.run_cli('prepare', '--plan', path, '--output-dir', self.root / name, *extra)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout), json.loads((self.root / name / 'review.json').read_text())

    def test_cache_reuses_pixels_across_fresh_bundles_and_label_changes(self):
        cold, original = self.cache_prepare('cold')
        self.plan['recordings'][0]['frames'][0]['label'] = 'New caption'
        warm, bundle = self.cache_prepare('warm')
        self.assertEqual(cold['cache'], {'enabled': True, 'hits': 0, 'extracted': 2})
        self.assertEqual(warm['cache'], {'enabled': True, 'hits': 2, 'extracted': 0})
        self.assertEqual([s['sha256'] for s in original['screenshots']], [s['sha256'] for s in bundle['screenshots']])
        Path(bundle['screenshots'][0]['path']).write_bytes(b'edited bundle only')
        again, restored = self.cache_prepare('again')
        self.assertEqual(again['cache']['hits'], 2)
        self.assertEqual(restored['screenshots'][0]['sha256'], original['screenshots'][0]['sha256'])

    def test_timestamp_crop_and_source_bytes_invalidate_only_matching_entries(self):
        self.cache_prepare('cold')
        self.plan['recordings'][0]['frames'][0]['seconds'] = 0.2
        result, _ = self.cache_prepare('timestamp')
        self.assertEqual((result['cache']['hits'], result['cache']['extracted']), (1, 1))
        self.plan['recordings'][0]['frames'][0]['crop'] = [0, 0, 32, 32]
        result, bundle = self.cache_prepare('crop')
        self.assertEqual((result['cache']['hits'], result['cache']['extracted']), (1, 1))
        self.assertEqual(bundle['screenshots'][0]['width'], 32)
        changed = self.root / 'changed.mp4'
        changed.write_bytes(self.video.read_bytes() + b'changed source bytes')
        self.plan['recordings'][0]['video'] = str(changed)
        result, _ = self.cache_prepare('source')
        self.assertEqual((result['cache']['hits'], result['cache']['extracted']), (0, 2))

    def test_damaged_cache_pixels_or_receipts_are_regenerated(self):
        self.cache_prepare('cold')
        entry = next((self.root / '.pr-demo-cache').rglob('*.png'))
        entry.write_bytes(b'corrupt cached frame')
        result, _ = self.cache_prepare('repair-pixels')
        self.assertEqual((result['cache']['hits'], result['cache']['extracted']), (1, 1))
        entry.with_suffix('.json').write_text('{')
        result, _ = self.cache_prepare('repair-receipt')
        self.assertEqual((result['cache']['hits'], result['cache']['extracted']), (1, 1))

    def test_no_cache_and_cache_location(self):
        self.cache_prepare('cold')
        result, _ = self.cache_prepare('uncached', extra=('--no-cache',))
        self.assertEqual(result['cache'], {'enabled': False, 'hits': 0, 'extracted': 2})
        custom = self.root / 'explicit-cache'
        self.cache_prepare('custom-cold', extra=('--cache-dir', str(custom)))
        result, _ = self.cache_prepare('custom-warm', extra=('--cache-dir', str(custom)))
        self.assertEqual(result['cache']['hits'], 2)
        path = self.root / 'cache-plan.json'
        result = self.run_cli('prepare', '--plan', path, '--output-dir', self.root / 'bad', '--cache-dir', self.root / 'bad' / 'cache')
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / 'bad').exists())

    def test_warm_cache_still_checks_timestamp_crop_evidence_and_manifest(self):
        self.cache_prepare('cold')
        del self.plan['recordings'][0]['cropEvidence']
        result = self.prepare()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('evidence', result.stderr.lower())

    def test_extractor_changes_invalidate_cached_frames(self):
        self.cache_prepare('cold')
        changed = self.root / 'changed-tool'
        changed.mkdir()
        shutil.copyfile(SCRIPT, changed / 'handoff.py')
        extractor = SCRIPT.with_name('extract-frames.py')
        (changed / 'extract-frames.py').write_bytes(extractor.read_bytes() + b'\n# Changed extraction pipeline fixture\n')
        result = subprocess.run([sys.executable, str(changed / 'handoff.py'), 'prepare',
            '--plan', str(self.root / 'cache-plan.json'), '--output-dir', str(self.root / 'new-tool')],
            text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['cache'], {'enabled': True, 'hits': 0, 'extracted': 2})



@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'ffmpeg/ffprobe required')
class ReviewFeedbackTests(unittest.TestCase):
    setUp = HandoffTests.setUp
    setUpClass = classmethod(HandoffTests.setUpClass.__func__)
    tearDownClass = classmethod(HandoffTests.tearDownClass.__func__)
    run_cli = HandoffTests.run_cli
    prepare = HandoffTests.prepare
    bundle = HandoffTests.bundle

    def test_tiny_valid_timestamps_are_sent_to_ffmpeg_as_decimal_text(self):
        self.plan['recordings'][0]['frames'][0]['seconds'] = 0.00001
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.bundle()['screenshots'][0]['seconds'], 0.00001)

    def test_supplied_empty_or_incomplete_manifests_cannot_claim_provenance(self):
        manifest = self.root / 'manifest.json'
        self.plan['recordings'][0]['manifest'] = str(manifest)
        for content in ({}, {'sha256': hashlib.sha256(self.video.read_bytes()).hexdigest()}):
            manifest.write_text(json.dumps(content))
            result = self.prepare()
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse((self.root / 'bundle').exists())


if __name__ == '__main__':
    unittest.main()
