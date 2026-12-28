# Helper contract

Requires Python 3.9+, `ffmpeg`, `ffprobe`, and the public Figma remote MCP server for canvas operations. Local tests also require Node 18+; no npm install is needed. The helpers never create a Figma file or search for a destination. Image uploads use only the connector-issued URLs supplied for the explicit per-run job order; see [figma-import.md](figma-import.md).

## Prepare media

Write JSON beside the current run's artifacts. Paths may be absolute or relative to the plan (recorder MP4/snapshot paths are relative to their manifest). IDs are stable logical identities, unique across clips and screens; use letters, digits, underscores, or hyphens.

```json
{
  "schemaVersion": 1,
  "review": {
    "id": "feature-options",
    "title": "Options — Design review",
    "overview": "Choose an option and save the result."
  },
  "requiredStates": ["opening", "saved", "alternative"],
  "gaps": [{ "id": "alternative", "reason": "Not shown in the supplied media" }],
  "recordings": [
    {
      "id": "save-flow",
      "label": "Save an option",
      "manifest": "/absolute/path/to/take.json",
      "uiVersion": "verified-version",
      "role": "current",
      "framing": "website",
      "frames": [
        { "id": "opening", "label": "Available options", "seconds": 1.2, "states": ["opening"] },
        { "id": "saved", "label": "Saved result", "seconds": 8.4, "states": ["saved"] }
      ]
    }
  ],
  "screenshots": []
}
```

This example declares **website-only** input. For composed recordings, use `framing: "composed"` and add `crop: [x, y, width, height]` plus `cropEvidence: "how these bounds were measured"`. Numeric bounds must come from the matching encoded frame/layout. Both fields can be overridden per frame. Unspecified framing also requires a measured crop when extracting frames.

Use the repository’s `record-pr-demo` skill for new capture. Existing ordinary MP4s can use `video`; recordings with a JSON manifest can use `manifest` instead. Supported manifest fields are `mp4`, `sha256`, optional `sizeBytes`, optional `metadata: {width, height, durationSeconds}`, and optional `scenarioSnapshot`/`scenarioSha256`. When a manifest is supplied, its MP4 hash, size, dimensions, duration, and scenario snapshot hash (when present) are checked. Original MP4s and snapshots are copied unchanged. Empty `frames` is allowed for recording-only coverage within a handoff.

For existing PNGs, use `screenshots: [{id, label, path, states, uiVersion, role}]`. They are copied at native dimensions. Roles are `current` (default), `before`, or `after`. Different known UI versions within one role fail preparation; unknown versions warn and need visual confirmation. Before and After may differ deliberately. The helper checks declared state coverage against screenshot `states` and explicit gaps, not whether the pixels actually show those states. A state shown only in video can be recorded as a gap in screenshot coverage with that explanation.

```sh
python3 "$SKILL_DIR/scripts/handoff.py" prepare --plan "$PLAN" --output-dir "$FRESH_BUNDLE_DIR"
python3 "$SKILL_DIR/scripts/handoff.py" verify --bundle "$FRESH_BUNDLE_DIR/review.json"
```

Preparation stages work privately and publishes a fresh bundle only after verification. `review.json` holds hashes, dimensions, source provenance, selected timestamps/crops, versions, and coverage. Keep its referenced files together at their recorded paths. `verify` checks local bytes and dimensions again; it is not visual or Figma verification. The older `extract-frames.py` remains available for standalone extraction.

Frame caching is enabled by default at `.pr-demo-cache` beside the output bundle. Keep this artifact directory outside checked-in code. For reruns in different output locations, pass `--cache-dir "$ARTIFACTS/media-cache"` with the same stable cache path; `--no-cache` bypasses cache reads and writes. Bundles still use fresh output directories and contain independent copies of all selected media.

Each frame key includes the actual recording SHA256, normalized timestamp, crop, extractor code hash, and ffmpeg build/version fingerprint. Captions, section membership, and output paths do not invalidate pixels. Cached PNG bytes, hash, dimensions, and input receipt are checked before reuse; missing/damaged entries regenerate. Final bundle verification still decodes all PNGs and checks original media. Extraction reads the verified copied MP4 so its cache key and pixels describe the same source snapshot. Results report cache hits, extracted frames, and elapsed milliseconds. The standalone extractor supports optional `--cache-dir` too.

## Plan workflow sections

Add `sections` to the plan before `prepare`. Choose boundaries from the review's user goals and decisions, independent of clip filenames or count. Put related comparison states next to each other in the referenced order. For example:

```json
"sections": [{
  "id": "choose-save",
  "title": "Choose and save",
  "overview": "Review the available choices and confirm the saved result.",
  "recordings": ["save-flow"],
  "screenshots": ["opening", "saved"],
  "columns": 2
}]
```

Each selected recording and screenshot belongs to exactly one section; source frames from one clip may appear in different sections. Reference stable media IDs. Empty, unknown, duplicated, or unassigned memberships fail validation. Titles are required; overviews are optional grounded copy. `columns` defaults to 3 and accepts 1–6. Native Grid lays out fixed-width media tracks and Hug rows without scaling the images. Existing plans without `sections` retain their flat layout for compatibility; new multi-workflow handoffs should declare sections.

## Assemble and refresh in Figma

Run the component initializers from [review-layout.md](review-layout.md), separately from review assembly. Build a small per-run `INPUT` using their actual returned IDs and parsed `review.json`:

```js
const INPUT = {
  pageId: actualReviewPageId,
  // For a genuinely new review only:
  create: true,
  // For a known root, pass rootId as well. The helper validates live ownership.
  components: {
    grouping: cards.grouping.id,
    inner: cards.inner.id,
    title: cards.title.id,
    titlePropertyKey: cards.title.titlePropertyKey,
    video: videoCard.componentId,
  },
  bundle: preparedReviewJson,
}
```

Keep the rich `review.json` locally. To stay within the connected tool's code-size limit, pass only `schemaVersion`, `review`, `sections` when present, and the two media arrays to the runtime; each media entry needs `id`, `label`, `path`, `width`, `height`, `sha256`, and optional `role`. Crop evidence, scenarios, coverage, and version provenance remain in the local bundle. Do not truncate IDs or omit selected assets to fit a call; reduce redundant metadata or split confirmations into batches.

Omit `video` for screenshot-only reviews. Inline the complete unchanged `scripts/review.js` source into the connected `use_figma` code, followed by **one** of these calls:

```js
return await ReviewHandoff.apply(figma, INPUT)
// If pendingMoves is nonempty, in a separate call after containers settle:
return await ReviewHandoff.relocate(figma, INPUT)
// Then apply again in a later call to finish placement.
// Inspect in a separate later tool call, with INPUT.rootId from apply:
return await ReviewHandoff.inspect(figma, INPUT)
// After uploads and source matching:
return await ReviewHandoff.confirm(figma, { ...INPUT, receipts })
// Read-only structural check:
return await ReviewHandoff.verify(figma, INPUT)
```

For bounded updates to an existing multi-section review, pass `sectionIds: [sectionId]` to update one workflow per call, in plan order. Omit it for a complete refresh; it does not remove unselected sections.

`apply` is both assembler and refresher. With sections, the feature overview remains the anchor and workflow Grouping Card instances stack below it. Each has its own named overview, relevant recordings, and wrapped screenshots. The agent chooses groupings; the renderer does not infer one section per video.

When an existing media group belongs under another section, `apply` creates the destination containers and reports `pendingMoves` without changing that group's position. Call `relocate` in a separate tool call to move the existing owned groups, then call `apply` again after native slots settle. It preserves the media nodes, fills, confirmations, and attached markup. It refuses to move groups reparented into unknown/manual containers. Retired flat rows are hidden only when empty and free of manual content; no media is deleted. Hierarchical Figma node paths may change during an intentional move, so resolve them again before any upload or confirmation. Subsequent same-plan reruns reuse the settled IDs.

Generated rows use horizontal Auto Layout; caption/media groups and card slots use vertical Auto Layout with Hug sizing. Media flows use native Grid with fixed-width tracks and Hug rows. Empty destinations reserve the planned media bounds while relocation is pending. Only page-level placement and conservative legacy/manual-layout fallback use calculated positions. Designer edits to sizing modes, absolute positioning, and manual flow layers are preserved and reported.

It selects the review page, creates linked instances, lays out native-size media, and returns created/mutated IDs, conflicts, and retained obsolete keys. It reserves retained assets' space and avoids placing new assets over manual flow layers. It does not clear content. In-file shared plugin metadata tracks logical keys, component identity, and last generated property values. Preserve review/media IDs across runs; use the live root when resuming. A stale explicit root ID fails instead of creating a duplicate. Legacy roots require explicit inspection/migration rather than automatic adoption; see [reruns.md](reruns.md).

`inspect` re-reads the settled tree and returns each screenshot/clip's actual `nodeId`, path, source SHA256, paint hash, dimensions, and status. Use those mappings for the connector upload workflow in [figma-import.md](figma-import.md).

## Confirm and verify imported media

After a successful committed upload, read the actual paint and construct a receipt:

```js
const receipts = [
  {
    kind: 'screenshot', // or 'recording'
    id: actualLogicalMediaId,
    sourceSha256: intendedBundleAsset.sha256,
    hash: actualLivePaintHash,
    // recording only: playbackObserved: true, only after actually watching it
  },
]
```

Receipts attest that the source was uploaded/matched. Never infer that association from a pre-existing paint. `confirm` rejects mismatched source/paint hashes before writing any batch metadata. Native slot replacement may produce a new untagged video child; confirmation binds it only after explicit source matching. Video fills are never overwritten by the runtime.

Statuses are per asset: `pending`, `present-unverified`, `imported`, or `replacement-pending` (the old confirmed fill is retained while new source bytes await import). A changed native paint invalidates old confirmation rather than being overwritten. Playback is a separate `unverified`/`observed` field.

`verify` is read-only. It reports fills/status, expected native dimensions, source aspect ratios, component links, clipping, and generated-item overlap. Pending assets keep `ok` false. It cannot validate semantic labels, judge visual usefulness, prove a receipt truthful, or observe playback. Always inspect screenshots and the live review.
