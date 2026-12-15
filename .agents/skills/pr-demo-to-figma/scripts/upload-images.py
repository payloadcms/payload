#!/usr/bin/env python3
"""Upload prepared PNGs to connector-issued single-use URLs, without retries.

The agent requests URLs for the explicit job order and handles Figma operations
with import-images.js. This helper never discovers a destination or hosts media.
"""
import argparse
import concurrent.futures
import hashlib
import json
import os
import tempfile
from pathlib import Path
import struct
import time
import urllib.error
import urllib.parse
import urllib.request


def read_json(path):
    return json.loads(Path(path).read_text())


def upload_plan(bundle, inspection, ids=None, force=False):
    if inspection.get('errors'):
        raise ValueError('Resolve inspection errors before upload')
    selected = set(ids) if ids is not None else None
    jobs, reused, found = [], [], set()
    for asset in bundle['screenshots']:
        if selected is not None and asset['id'] not in selected:
            continue
        target = next((n for n in inspection['screenshots'] if n['id'] == asset['id']), None)
        if not target or not target.get('nodeId') or target.get('sourceSha256') != asset['sha256']:
            raise ValueError('Source/target mapping mismatch: ' + asset['id'])
        found.add(asset['id'])
        job = {'id': asset['id'], 'path': asset['path'], 'sourceSha256': asset['sha256'],
                     'width': asset['width'], 'height': asset['height'],
                     'targetNodeId': target['nodeId'], 'previousHash': target.get('hash'),
                     'previousPaints': target.get('paints')}
        png_bytes(job)
        if (not force and target.get('status') == 'imported' and target.get('hash')
                and target.get('confirmedSourceSha256') == asset['sha256']
                and target.get('confirmedHash') == target['hash']
                and (target.get('width'), target.get('height')) == (asset['width'], asset['height'])):
            reused.append({k: job[k] for k in ('id', 'sourceSha256', 'targetNodeId', 'previousHash')})
        else:
            jobs.append(job)
    if selected is not None and selected != found:
        raise ValueError('Unknown screenshot ID')
    if len(jobs) > 60:
        raise ValueError('Choose at most 60 pending screenshots with --ids per upload batch')
    if len(found) != len(jobs) + len(reused):
        raise ValueError('Screenshot IDs must be unique')
    return {'schemaVersion': 1, 'jobs': jobs, 'reused': reused,
            'counts': {'upload': len(jobs), 'reused': len(reused)}}


def jobs_from(bundle, inspection, ids=None):
    return upload_plan(bundle, inspection, ids)['jobs']


def png_bytes(job):
    data = Path(job['path']).read_bytes()
    if len(data) > 10 * 1024 * 1024:
        raise ValueError('PNG exceeds connector limit: ' + job['id'])
    if hashlib.sha256(data).hexdigest() != job['sourceSha256']:
        raise ValueError('Local source hash changed: ' + job['id'])
    if len(data) < 33 or data[:8] != b'\x89PNG\r\n\x1a\n' or data[12:16] != b'IHDR':
        raise ValueError('Prepared PNG required: ' + job['id'])
    if struct.unpack('>II', data[16:24]) != (job['width'], job['height']):
        raise ValueError('PNG dimensions differ: ' + job['id'])
    return data


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError('Upload redirect refused')


def upload_one(job, url, data):
    start = time.monotonic()
    result = {k: v for k, v in job.items() if k != 'path'}
    try:
        request = urllib.request.Request(url, data=data, headers={'Content-Type': 'image/png'}, method='POST')
        with urllib.request.build_opener(NoRedirect).open(request, timeout=60) as response:
            body = json.loads(response.read(65536))
            if not 200 <= response.status < 300 or not body.get('imageHash') or not body.get('placedOnNodeId'):
                raise ValueError('Connector response lacks a committed image hash/placement')
            result.update(ok=True, hash=body['imageHash'], placedOnNodeId=body['placedOnNodeId'])
    except Exception as error:
        # A timeout/HTTP error can occur after placement. Never retry a single-use URL.
        # Keep URLs and response bodies out of logs and persistent receipts.
        result.update(ok=False, status='inspect-before-retry', error=type(error).__name__)
    result['elapsedMs'] = round((time.monotonic() - start) * 1000)
    return result


def write_snapshot(*, output, state):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', dir=output.parent, prefix=output.name + '.', suffix='.tmp', delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(state, stream, indent=2)
            stream.write('\n')
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, output)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def upload(jobs, urls, output, workers=4):
    if isinstance(jobs, dict):
        jobs = jobs['jobs']
    if not 1 <= len(jobs) <= 60:
        raise ValueError('Upload only 1–60 pending images; no upload call is needed when all are reused')
    entries = urls.get('uploads', [])
    if len(entries) != len(jobs):
        raise ValueError('URL count must match the explicit job order')
    if not 1 <= workers <= 8:
        raise ValueError('workers must be between 1 and 8')
    # Check the whole batch before consuming any single-use URL.
    payloads = [png_bytes(j) for j in jobs]
    for entry in entries:
        parsed = urllib.parse.urlsplit(entry.get('submitUrl', ''))
        if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError('Expected an exact HTTPS upload URL from the connector')
        if entry.get('targetNodeId'):
            raise ValueError('Temporary import requires URLs requested without nodeIds')
    output = Path(output)
    start = time.monotonic()
    state = {'schemaVersion': 1, 'images': [], 'pending': [j['id'] for j in jobs]}
    # Reserve the output first. An interrupted batch must be inspected, not rerun.
    with output.open('x') as stream:
        json.dump(state, stream)
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(upload_one, j, u['submitUrl'], data): j['id']
                   for j, u, data in zip(jobs, entries, payloads)}
        for future in concurrent.futures.as_completed(futures):
            result = future.result()
            state['images'].append(result)
            state['pending'].remove(result['id'])
            state['elapsedMs'] = round((time.monotonic() - start) * 1000)
            write_snapshot(output=output, state=state)
    return state


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    plan = commands.add_parser('plan')
    plan.add_argument('--bundle', required=True)
    plan.add_argument('--inspection', required=True)
    plan.add_argument('--ids', nargs='+')
    plan.add_argument('--output', required=True)
    plan.add_argument('--force', action='store_true', help='Reimport even confirmed matching images')
    run = commands.add_parser('upload')
    run.add_argument('--jobs', required=True)
    run.add_argument('--urls', required=True)
    run.add_argument('--output', required=True)
    run.add_argument('--workers', type=int, default=4)
    args = parser.parse_args()
    try:
        if args.command == 'plan':
            planned = upload_plan(read_json(args.bundle), read_json(args.inspection), args.ids, args.force)
            with Path(args.output).open('x') as stream:
                json.dump(planned, stream, indent=2)
            print(json.dumps({**planned['counts'], 'ids': [j['id'] for j in planned['jobs']]}))
        else:
            result = upload(read_json(args.jobs), read_json(args.urls), args.output, args.workers)
            failed = [r['id'] for r in result['images'] if not r['ok']]
            print(json.dumps({'uploaded': len(result['images']) - len(failed), 'failed': failed, 'elapsedMs': result['elapsedMs']}))
            return bool(failed)
    except (ValueError, KeyError, OSError) as error:
        parser.exit(1, str(error) + '\n')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
