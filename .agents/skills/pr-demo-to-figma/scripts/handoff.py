#!/usr/bin/env python3
"""Prepare and verify a local review bundle. Standard library + ffmpeg/ffprobe."""
import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time

sys.dont_write_bytecode = True


def read_json(path):
    return json.loads(Path(path).read_text())


def sha(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest() if hasattr(hashlib, 'file_digest') else _hash_stream(stream)


def _hash_stream(stream):
    digest = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b''):
        digest.update(chunk)
    return digest.hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def identifier(value):
    require(isinstance(value, str) and re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}', value),
            'IDs must contain only letters, numbers, underscores and hyphens: ' + str(value))
    return value


def text(value, label):
    require(isinstance(value, str) and value.strip(), label + ' must be nonempty text')
    return value


def resolve(value, base):
    path = Path(text(value, 'Path')).expanduser()
    return (base / path).resolve() if not path.is_absolute() else path.resolve()


def probe(path):
    raw = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=width,height:format=duration', '-of', 'json', str(path)], text=True))
    stream = raw['streams'][0]
    width, height, duration = stream['width'], stream['height'], float(raw['format']['duration'])
    require(width > 0 and height > 0 and math.isfinite(duration) and duration > 0, 'Invalid video metadata')
    return {'width': width, 'height': height, 'durationSeconds': duration}


def png_size(path):
    with Path(path).open('rb') as stream:
        header = stream.read(24)
    require(len(header) == 24 and header[:8] == b'\x89PNG\r\n\x1a\n' and header[12:16] == b'IHDR',
            'Expected full-resolution PNG: ' + str(path))
    size = struct.unpack('>II', header[16:24])
    require(all(value > 0 for value in size), 'PNG dimensions must be positive')
    # A plausible IHDR alone is not a usable screenshot. Decode the actual pixels.
    subprocess.run(['ffmpeg', '-v', 'error', '-xerror', '-nostdin', '-i', str(path),
                    '-frames:v', '1', '-f', 'null', '-'], check=True, capture_output=True)
    return size


def fingerprint(path):
    return {'sha256': sha(path), 'sizeBytes': Path(path).stat().st_size}


def check_hash(path, expected):
    require(sha(path) == expected, 'SHA256 hash mismatch: ' + str(path))


def crop_for(frame, recording):
    crop = frame.get('crop', recording.get('crop'))
    if crop is not None:
        text(frame.get('cropEvidence', recording.get('cropEvidence')), 'Measured crop evidence')
    else:
        require(recording.get('framing') == 'website',
                'A composed/unspecified recording requires measured crop bounds for every frame')
    return crop


def review_sections(sections, recordings, screenshots):
    if sections is None:
        return None
    require(isinstance(sections, list) and sections, 'sections must be a nonempty array')
    available = {'recordings': set(recordings), 'screenshots': set(screenshots)}
    assigned = {kind: set() for kind in available}
    keys, result = set(), []
    for section in sections:
        key = identifier(section.get('id'))
        require(key not in keys, 'Duplicate section ID: ' + key)
        keys.add(key)
        title = text(section.get('title'), 'Section title')
        columns = section.get('columns', 3)
        require(type(columns) is int and 1 <= columns <= 6, 'Section columns must be an integer from 1 to 6')
        item = {'id': key, 'title': title, 'columns': columns}
        if 'overview' in section:
            item['overview'] = text(section['overview'], 'Section overview')
        for kind in available:
            refs = section.get(kind, [])
            require(isinstance(refs, list), 'Section media references must be arrays')
            for ref in refs:
                require(isinstance(ref, str) and ref in available[kind], 'Unknown section ' + kind + ' reference: ' + str(ref))
                require(ref not in assigned[kind], 'Duplicate section membership: ' + ref)
                assigned[kind].add(ref)
            item[kind] = refs
        require(item['recordings'] or item['screenshots'], 'Empty section: ' + key)
        result.append(item)
    for kind in available:
        require(available[kind] == assigned[kind], 'Incomplete section membership for ' + kind)
    return result


def prepare(plan_path, output, cache_dir=None, use_cache=True):
    started = time.monotonic()
    plan_path, output = plan_path.resolve(), output.resolve()
    require(not output.exists(), 'Output directory already exists; choose a fresh directory')
    cache_dir = (Path(cache_dir).expanduser().resolve() if cache_dir else output.parent / '.pr-demo-cache') if use_cache else None
    if cache_dir:
        require(cache_dir != output and output not in cache_dir.parents, 'Cache must live outside the output bundle')
    cache_stats = {'enabled': use_cache, 'hits': 0, 'extracted': 0}
    plan = read_json(plan_path)
    require(plan.get('schemaVersion') == 1, 'Unsupported plan schemaVersion')
    review = plan['review']
    identifier(review['id'])
    for key in ('title', 'overview'):
        text(review.get(key), 'review.' + key)
    sections = review_sections(plan.get('sections'),
        [r.get('id') for r in plan.get('recordings', [])],
        [f.get('id') for r in plan.get('recordings', []) for f in r.get('frames', [])] +
        [f.get('id') for f in plan.get('screenshots', [])])
    ids, versions, warnings, covered = set(), {}, [], set()

    def register(item):
        key = identifier(item.get('id'))
        require(key not in ids, 'Duplicate ID: ' + key)
        ids.add(key)
        text(item.get('label'), key + '.label')
        role = item.get('role', 'current')
        require(role in ('current', 'before', 'after'), 'Unknown media role: ' + str(role))
        version = item.get('uiVersion')
        if version:
            versions.setdefault(role, set()).add(text(version, 'uiVersion'))
        else:
            warnings.append(key + ': UI version unknown; confirm visual compatibility')
        return {'id': key, 'label': item['label'], 'role': role, 'uiVersion': version}

    def states(item):
        values = item.get('states', [])
        require(isinstance(values, list), 'states must be an array')
        for value in values:
            covered.add(identifier(value))
        return values

    output.parent.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix='.' + output.name + '-', dir=output.parent))
    try:
        bundle = {'schemaVersion': 1, 'review': review, 'recordings': [], 'screenshots': [],
                  'warnings': warnings, 'planSha256': sha(plan_path)}
        if sections is not None:
            bundle['sections'] = sections
        spec = importlib.util.spec_from_file_location('extract_frames', Path(__file__).with_name('extract-frames.py'))
        extractor = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(extractor)
        for recording in plan.get('recordings', []):
            entry = register(recording)
            manifest, manifest_path = {}, None
            if 'manifest' in recording:
                manifest_path = resolve(recording['manifest'], plan_path.parent)
                manifest = read_json(manifest_path)
                require(isinstance(manifest, dict), 'Recording manifest must be an object')
                require(manifest.get('mp4'), 'Recording manifest must include its MP4 path')
            source = resolve(manifest.get('mp4', recording.get('video')), manifest_path.parent if manifest_path else plan_path.parent)
            if manifest_path is not None:
                require(manifest.get('sha256'), 'Recording manifest must include a SHA256 hash')
                check_hash(source, manifest['sha256'])
                if 'sizeBytes' in manifest:
                    require(source.stat().st_size == manifest['sizeBytes'], 'Recording size mismatch')
            metadata = probe(source)
            for field in ('width', 'height', 'durationSeconds'):
                expected = manifest.get('metadata', {}).get(field)
                if expected is not None:
                    require(abs(metadata[field] - expected) <= (0.15 if field == 'durationSeconds' else 0),
                            'Recording metadata mismatch: ' + field)
            relative = Path('recordings') / (entry['id'] + '.mp4')
            (stage / relative).parent.mkdir(exist_ok=True)
            shutil.copyfile(source, stage / relative)
            entry.update(metadata, path=str(output / relative), sourcePath=str(source), **fingerprint(stage / relative))
            if manifest_path is not None:
                require(entry['sha256'] == manifest['sha256'], 'Recording changed while copying; hash mismatch')
            if manifest_path:
                entry['manifestSha256'] = sha(manifest_path)
                entry['sourceManifest'] = str(manifest_path)
            snapshot = manifest.get('scenarioSnapshot')
            if snapshot:
                snapshot = resolve(snapshot, manifest_path.parent)
                require(manifest.get('scenarioSha256'), 'Scenario snapshot needs its hash')
                check_hash(snapshot, manifest['scenarioSha256'])
                target = relative.with_suffix('.scenario.mjs')
                shutil.copyfile(snapshot, stage / target)
                entry['scenario'] = {'path': str(output / target), **fingerprint(stage / target)}
            bundle['recordings'].append(entry)
            frames = recording.get('frames', [])
            if frames:
                requests = []
                screen_entries = []
                for frame in frames:
                    data = dict(frame, uiVersion=recording.get('uiVersion'), role=recording.get('role', 'current'))
                    screen = register(data)
                    crop = crop_for(frame, recording)
                    request = {'label': frame['id'], 'seconds': frame['seconds']}
                    if crop is not None:
                        request['crop'] = crop
                    requests.append(request)
                    screen.update(sourceRecordingId=entry['id'], sourceSha256=entry['sha256'], states=states(frame))
                    if crop is not None:
                        screen['cropEvidence'] = frame.get('cropEvidence', recording.get('cropEvidence'))
                    screen_entries.append(screen)
                request_path = stage / ('.' + entry['id'] + '-frames.json')
                request_path.write_text(json.dumps(requests))
                frame_dir = stage / 'screenshots' / entry['id']
                frame_dir.parent.mkdir(exist_ok=True)
                extraction = extractor.extract_frames(video=stage / relative, frames_path=request_path,
                    output_dir=frame_dir, cache_dir=cache_dir)
                for metric in ('hits', 'extracted'):
                    cache_stats[metric] += extraction['cache'][metric]
                extracted = read_json(frame_dir / 'screens.json')['screens']
                for screen, extracted_screen in zip(screen_entries, extracted):
                    for key in ('seconds', 'width', 'height', 'sha256', 'sizeBytes', 'crop', 'cacheHit'):
                        if key in extracted_screen:
                            screen[key] = extracted_screen[key]
                    screen['path'] = str(output / Path(extracted_screen['path']).relative_to(stage))
                    bundle['screenshots'].append(screen)
                request_path.unlink()
                (frame_dir / 'screens.json').unlink()
        for source_screen in plan.get('screenshots', []):
            screen = register(source_screen)
            source = resolve(source_screen['path'], plan_path.parent)
            width, height = png_size(source)
            relative = Path('screenshots') / (screen['id'] + '.png')
            (stage / relative).parent.mkdir(exist_ok=True)
            shutil.copyfile(source, stage / relative)
            screen.update(path=str(output / relative), sourcePath=str(source), width=width, height=height,
                          states=states(source_screen), **fingerprint(stage / relative))
            bundle['screenshots'].append(screen)
        require(bundle['recordings'] or bundle['screenshots'], 'No media selected')
        for role, selected in versions.items():
            require(len(selected) <= 1, 'Incompatible UI versions for role ' + role + ': ' + ', '.join(sorted(selected)))
        required = {identifier(value) for value in plan.get('requiredStates', [])}
        gaps = plan.get('gaps', [])
        gap_ids = set()
        for gap in gaps:
            identifier(gap['id'])
            text(gap.get('reason'), 'Gap reason')
            require(gap['id'] in required and gap['id'] not in covered and gap['id'] not in gap_ids,
                    'Gap must identify one uncovered required state: ' + gap['id'])
            gap_ids.add(gap['id'])
        missing = sorted(required - covered - gap_ids)
        require(not missing, 'Uncovered required states need explicit gaps: ' + ', '.join(missing))
        bundle['coverage'] = {'required': sorted(required), 'covered': sorted(covered), 'gaps': gaps, 'missing': missing}
        bundle['cache'] = cache_stats
        (stage / 'review.json').write_text(json.dumps(bundle, indent=2) + '\n')
        # Verify copied originals and extracted pixels before making the bundle visible.
        verify(bundle, path_base=(output, stage))
        stage.rename(output)
        return {'bundle': str(output / 'review.json'), 'recordings': len(bundle['recordings']),
                'screenshots': len(bundle['screenshots']), 'coverage': bundle['coverage'], 'warnings': warnings,
                'cache': cache_stats, 'elapsedMs': round((time.monotonic() - started) * 1000)}
    finally:
        if stage.exists():
            shutil.rmtree(stage)


def verify(bundle, path_base=None):
    require(bundle.get('schemaVersion') == 1, 'Unsupported bundle schemaVersion')
    review_sections(bundle.get('sections'), [a['id'] for a in bundle['recordings']],
                    [a['id'] for a in bundle['screenshots']])
    def local(path):
        return path_base[1] / Path(path).relative_to(path_base[0]) if path_base else Path(path)
    for kind in ('recordings', 'screenshots'):
        for asset in bundle[kind]:
            path = local(asset['path'])
            check_hash(path, asset['sha256'])
            require(path.stat().st_size == asset['sizeBytes'], 'Size mismatch: ' + str(path))
            actual = probe(path) if kind == 'recordings' else dict(zip(('width', 'height'), png_size(path)))
            for key in ('width', 'height'):
                require(actual[key] == asset[key], 'Dimension mismatch: ' + str(path))
            if asset.get('scenario'):
                check_hash(local(asset['scenario']['path']), asset['scenario']['sha256'])
    return {'ok': True, 'recordings': len(bundle['recordings']), 'screenshots': len(bundle['screenshots']),
            'scope': 'Local bytes and dimensions; visual state labels and live Figma are not verified'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    prep = commands.add_parser('prepare')
    prep.add_argument('--plan', type=Path, required=True)
    prep.add_argument('--output-dir', type=Path, required=True)
    cache = prep.add_mutually_exclusive_group()
    cache.add_argument('--cache-dir', type=Path, help='Stable artifact cache; defaults to .pr-demo-cache beside output')
    cache.add_argument('--no-cache', action='store_true', help='Extract every selected frame without reading/writing a cache')
    check = commands.add_parser('verify')
    check.add_argument('--bundle', type=Path, required=True)
    args = parser.parse_args()
    try:
        result = prepare(args.plan, args.output_dir, args.cache_dir, not args.no_cache) if args.command == 'prepare' else verify(read_json(args.bundle))
        print(json.dumps(result, indent=2))
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError, IndexError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
