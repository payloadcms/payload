#!/usr/bin/env python3
"""Extract chosen full-resolution video frames for a Figma design review."""

import argparse
from decimal import Decimal
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time


def run_json(*, command):
    result = subprocess.run(command, check=True, capture_output=True, text=True)
    return json.loads(result.stdout)


CACHE_VERSION = 1


def file_sha(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for data in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(data)
    return digest.hexdigest()


def cache_inputs(video):
    version = subprocess.check_output(['ffmpeg', '-version'])
    return {'schemaVersion': CACHE_VERSION, 'sourceSha256': file_sha(video),
            'extractorSha256': file_sha(__file__),
            'ffmpegVersionSha256': hashlib.sha256(version).hexdigest()}


def cached_frame(cache_dir, inputs, output):
    key = hashlib.sha256(json.dumps(inputs, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    entry = Path(cache_dir) / 'frames' / key[:2] / key
    hit = False
    try:
        receipt = json.loads(entry.with_suffix('.json').read_text())
        image = entry.with_suffix('.png')
        data = image.read_bytes()
        if (receipt['inputs'] == inputs and receipt['sha256'] == hashlib.sha256(data).hexdigest()
                and receipt['sizeBytes'] == len(data) and len(data) >= 33
                and data[:8] == b'\x89PNG\r\n\x1a\n' and data[12:16] == b'IHDR'
                and list(struct.unpack('>II', data[16:24])) == receipt['dimensions']):
            # Copies keep each bundle independent and prevent edits from corrupting the cache.
            output.write_bytes(data)
            hit = True
    except (OSError, ValueError, KeyError, TypeError, struct.error):
        pass
    return hit, entry


def save_frame(entry, inputs, output, width, height):
    entry.parent.mkdir(parents=True, exist_ok=True)
    # Publish the receipt last. Interrupted/concurrent writes are verified on every read.
    with tempfile.TemporaryDirectory(prefix='.frame-', dir=entry.parent) as temporary:
        image = Path(temporary) / 'image.png'
        shutil.copyfile(output, image)
        receipt = Path(temporary) / 'receipt.json'
        receipt.write_text(json.dumps({'inputs': inputs, 'sha256': file_sha(image),
            'sizeBytes': image.stat().st_size, 'dimensions': [width, height]}))
        os.replace(image, entry.with_suffix('.png'))
        os.replace(receipt, entry.with_suffix('.json'))


def extract_frames(*, video, frames_path, output_dir, crop=None, cache_dir=None):
    started = time.monotonic()
    for tool in ("ffmpeg", "ffprobe"):
        if not shutil.which(tool):
            raise ValueError(f"Required tool is unavailable: {tool}")

    video = video.resolve(strict=True)
    frames = json.loads(frames_path.read_text(encoding="utf-8"))
    if not isinstance(frames, list) or not frames:
        raise ValueError("The frames file must contain a nonempty JSON array")

    probe = run_json(command=[
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height:format=duration", "-of", "json", str(video),
    ])
    if not probe.get("streams"):
        raise ValueError("The source has no video stream")
    source_width = probe["streams"][0]["width"]
    source_height = probe["streams"][0]["height"]
    duration = float(probe.get("format", {}).get("duration", "nan"))
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError("Cannot determine a positive video duration")

    for index, frame in enumerate(frames, start=1):
        if not isinstance(frame, dict):
            raise ValueError(f"Frame {index} must be an object")
        seconds = frame.get("seconds")
        label = frame.get("label")
        if (
            isinstance(seconds, bool)
            or not isinstance(seconds, (int, float))
            or not math.isfinite(seconds)
            or not 0 <= seconds < duration
        ):
            raise ValueError(f"Frame {index} needs seconds in [0, {duration})")
        if not isinstance(label, str) or not label.strip():
            raise ValueError(f"Frame {index} needs a nonempty label")
        region = frame.get("crop", crop)
        if region is not None:
            if (
                not isinstance(region, (list, tuple))
                or len(region) != 4
                or any(isinstance(value, bool) or not isinstance(value, int) for value in region)
            ):
                raise ValueError(f"Frame {index} crop must be [x, y, width, height] in pixels")
            x, y, width, height = region
            if x < 0 or y < 0 or width <= 0 or height <= 0 or x + width > source_width or y + height > source_height:
                raise ValueError(f"Frame {index} crop is outside the source video")

    output_dir = output_dir.resolve()
    output_dir.mkdir(parents=True, exist_ok=False)
    screens = []
    shared_inputs = cache_inputs(video) if cache_dir is not None else None
    hits = 0
    for index, frame in enumerate(frames, start=1):
        label = frame["label"].strip()
        slug = re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")[:64] or "screen"
        output = output_dir / f"{index:02d}-{slug}.png"
        region = frame.get("crop", crop)
        inputs = {**shared_inputs, 'seconds': format(float(frame['seconds']), '.17g'),
                  'crop': list(region) if region is not None else None} if shared_inputs else None
        hit, entry = cached_frame(cache_dir, inputs, output) if inputs else (False, None)
        hits += int(hit)
        filters = []
        if region is not None:
            x, y, width, height = region
            filters = ["-vf", f"format=rgb24,crop={width}:{height}:{x}:{y}:exact=1"]
        if not hit:
            subprocess.run([
                "ffmpeg", "-v", "error", "-nostdin", "-n",
                "-ss", format(Decimal(str(frame["seconds"])), "f"), "-i", str(video),
                "-map", "0:v:0", *filters, "-frames:v", "1", str(output),
            ], check=True, capture_output=True, text=True)
        if not output.is_file():
            raise ValueError(f"No frame decoded at {frame['seconds']} seconds")
        data = output.read_bytes()
        if len(data) < 24 or data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
            raise ValueError(f"Extracted image is not a PNG: {output}")
        width, height = struct.unpack(">II", data[16:24])
        if entry is not None and not hit:
            save_frame(entry, inputs, output, width, height)
        screens.append({
            "path": str(output),
            "label": label,
            "seconds": frame["seconds"],
            "cacheHit": hit,
            **({"crop": list(region)} if region is not None else {}),
            "width": width,
            "height": height,
            "sizeBytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
        })

    manifest = output_dir / "screens.json"
    manifest.write_text(json.dumps({
        "sourceVideo": str(video),
        "durationSeconds": duration,
        "sourceWidth": source_width,
        "sourceHeight": source_height,
        "screens": screens,
    }, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {"manifest": str(manifest), "screens": screens,
            "cache": {"enabled": cache_dir is not None, "hits": hits,
                      "extracted": len(screens) - hits,
                      "elapsedMs": round((time.monotonic() - started) * 1000)}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--frames", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--crop", nargs=4, type=int, metavar=("X", "Y", "WIDTH", "HEIGHT"),
                        help="Extract only this video region; per-frame crop arrays override it")
    parser.add_argument("--cache-dir", type=Path, help="Reusable content-addressed PNG cache outside the bundle")
    args = parser.parse_args()
    try:
        result = extract_frames(
            video=args.video, frames_path=args.frames, output_dir=args.output_dir, crop=args.crop, cache_dir=args.cache_dir,
        )
    except subprocess.CalledProcessError as error:
        print(f"Media command failed: {error.stderr or error}", file=sys.stderr)
        return 1
    except (OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
