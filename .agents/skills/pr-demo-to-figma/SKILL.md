---
name: pr-demo-to-figma
description: 'On explicit request, plan UI coverage, capture missing states with the repo recorder, and create or refresh the related Figma Design handoff.'
---

# PR demo to Figma

Create or refresh a design review with a short UI overview, original recordings, and separate labeled screenshots for designer feedback.

Perform Figma operations only for an explicit handoff request. Recording-only requests and skill maintenance do not authorize creating a Figma file; local preparation and regression tests need no Figma destination. Keep per-run plans, media, IDs, and results outside the reusable skill and checked-in repository. Do not add recorder hooks or a persistent feature-to-file registry.

For local media preparation, install Python 3.9+ and `ffmpeg`/`ffprobe`. Figma assembly requires edit access to the destination and a supported AI client connected to the [public Figma remote MCP server](https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/). Account, plan, and client requirements apply; see [figma-import.md](references/figma-import.md). For capture, use the repository’s `record-pr-demo` skill at `.agents/skills/record-pr-demo/SKILL.md`; existing MP4s can be reused without recording again.

## 1. Resolve scope and destination

Use the request, conversation, and live canvas to find the related review. Compare the feature and UI purpose, rather than recording names or modification times. Reuse the same file, page, root, and components for related work. Follow [reruns.md](references/reruns.md); ask only when the destination or semantic match is materially ambiguous.

Create a Figma **Design** file only when no related review exists. Use the user's selected plan; ask which plan only if the tool requires a choice. Follow the connected tools' prerequisite skills and session instructions in [figma-import.md](references/figma-import.md). Do not change sharing, invite people, publish, or post messages as part of a handoff.

## 2. Plan meaningful states

Identify the useful opening, intermediate, alternative, and result states before choosing media. Review the scenario and original recording; a contact sheet helps locate timestamps but is too small to import. Keep complementary current clips, one suitable take per flow. Check visual compatibility, and separate Before/After explicitly; never invent a missing state or Before version.

For a feature/PR handoff, use the repository's `record-pr-demo` skill to capture missing states within the authorized scope. For conversion of specific supplied media, respect that boundary and report gaps. Read [capture-planning.md](references/capture-planning.md) when capture or scope decisions are needed.

Plan named sections around user goals, related decisions, and coherent workflows. Assign their recordings and screenshots explicitly; several clips can support one section, and frames from one clip can support several sections. Keep comparison states adjacent and choose a manageable column count without shrinking screenshots.

Write this section plan using [automation.md](references/automation.md), alongside grounded overviews, state labels, timestamps, stable IDs, versions, and coverage gaps. Code validates membership and lays out the groups; the agent judges their meaning.

## 3. Prepare and inspect media

```sh
python3 "$SKILL_DIR/scripts/handoff.py" prepare --plan "$PLAN" --output-dir "$FRESH_BUNDLE_DIR"
python3 "$SKILL_DIR/scripts/handoff.py" verify --bundle "$FRESH_BUNDLE_DIR/review.json"
```

Resolve `SKILL_DIR` to this installation. The helper validates recorder hashes, preserves original MP4 bytes, extracts full-resolution PNGs, checks declared coverage/version compatibility, and writes `review.json`. It refuses overwrites and incomplete bundles. Repeated preparations reuse verified frame-cache entries; controls are in [automation.md](references/automation.md).

Default screenshots to website content only, retaining the website's own navigation. Composed recordings require measured crop bounds and evidence, per recording or frame; never reuse a universal offset. The original video remains uncropped. Prefer suitable full-resolution PNG sources when available. Inspect every selected PNG at readable size: distinct settled states, complete menus, intact website bounds, suitable content. Do not upscale contact sheets or fabricate pixels.

## 4. Assemble or refresh, then import

Use the component initializers and `ReviewHandoff` runtime in [automation.md](references/automation.md). [review-layout.md](references/review-layout.md) describes the visual contract; scripts own layout mechanics. Apply the same runtime for new reviews and refreshes. Each planned section gets related recordings and a native screenshot grid; structural containers use Auto Layout. For regrouping existing media, follow the separate relocation phase in the helper contract. Inspect its conflicts and retained obsolete nodes; preserve designer edits, annotations, component styling, comments, and existing media.

Run `inspect` in a **later Figma call** after assembly so native slots have settled. Use its actual source-to-node mapping for uploads; confirmed matching fills are reused after this live check. Use the reusable temporary import/upload/transfer helpers in [figma-import.md](references/figma-import.md), which confirm successful PNG imports against their source SHA256 and actual live paint hash. Never fabricate upload receipts or video hashes. An image endpoint does not imply MP4 support; a placeholder/poster is not an imported video. Keep each unsupported clip pending and deliver its original MP4.

## 5. Verify and deliver

Run the read-only `verify`, resolve structural errors, and inspect the live overview plus representative screens. It checks dimensions, links, paints, overlap, clipping, and per-clip status. Visually check labels, meaningful coverage, and preserved markup. Presence of a native video fill does not prove playback; report playback only after observing it.

Return the Figma link, screenshot count, material gaps/conflicts, and each clip's import/playback status. Explain that screenshot pixels are flattened; labels, frames, and designer markup remain editable. Embed **every selected original MP4**, plus a clickable local file link for each, even if delivered earlier:

```md
![Descriptive recording label](/absolute/path/to/original.mp4)
[Download recording](/absolute/path/to/original.mp4)
```

When native import is pending, give the matching-fill placement step from the import reference and say the handoff still has pending video imports. Do not claim a prepared local bundle is a completed Figma handoff.

For regression tests using an existing recording, read [testing.md](references/testing.md).
