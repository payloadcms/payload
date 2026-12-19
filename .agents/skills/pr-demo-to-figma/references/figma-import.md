# Public Figma setup and media import

## Requirements and connection

Use a Figma account with edit access and an AI client that supports the [public remote MCP server](https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/). Follow its sign-in flow and the [public write-to-canvas requirements](https://developers.figma.com/docs/figma-mcp-server/write-to-canvas/). Availability depends on the supported client, account, and plan. A read-only connection can prepare local media but cannot assemble the canvas.

Discover the connected server's current schemas for the public tools `use_figma`, `upload_assets`, `get_screenshot`, and, when needed, `create_new_file`. Tool prefixes can differ by client. Read their returned instructions and any publicly supplied Figma skills; the [public server guide](https://github.com/figma/mcp-server-guide) is available when those skills are not installed. Follow the client’s normal Figma sign-in and file-opening workflow.

Resolve the related user-provided Figma Design file first. For a new destination, create a file through `create_new_file` using its advertised schema, or use an empty file the user creates normally. Keep the returned file URL/IDs. Run component initialization and review assembly in separate calls as described in [automation.md](automation.md). Each script selects its target page once. `inspect` runs in a later call after assembly; retain its settled source-to-target mapping locally.

The scripts use publicly documented [component slots](https://developers.figma.com/docs/plugins/working-with-component-properties/), [Auto Layout and Grid](https://developers.figma.com/docs/plugins/api/properties/nodes-layoutmode/), variables, and shared plugin data. Those are Figma file features; the renderer handles their mechanics. Check the connected server supports the required API surface before mutation. An unsupported client/version should leave a verified local bundle and a specific capability report rather than inventing API calls.

## PNG import

Use the reusable temporary import-page workflow for raster PNGs. It works with hierarchical instance IDs and keeps the target nodes, dimensions, and component links intact. `scripts/import-images.js` runs in Figma; `scripts/upload-images.py` runs locally. Neither discovers a destination. Keep run inputs/results outside the skill.

1. Run `ReviewHandoff.inspect` in a later call after assembly. Save the settled report locally. Run the existing bundle verifier before uploading. Plan reuse from this fresh live report, with at most 60 pending screenshots per batch:

   ```sh
   python3 "$SKILL_DIR/scripts/upload-images.py" plan --bundle "$BUNDLE/review.json" --inspection "$RUN/inspection.json" --output "$RUN/jobs.json"
   ```

   Use optional `--ids screen-one screen-two` for a subset. The helper validates every selected source hash, PNG header/dimensions, and target mapping. Its output is `{schemaVersion, jobs, reused, counts}`. It skips an upload only when the fresh inspection reports `imported`, the confirmed source SHA matches the local PNG, the actual image hash matches its confirmed hash, and native dimensions match. This reuses verified in-file confirmations without a separate feature/file registry. An older report without confirmation evidence needs an upload. Never use an old local report as a substitute for a fresh Figma read.

   **If `counts.upload` is zero, stop here:** no temporary import page, upload URLs, transfer, or new confirmation is needed. Continue with final live verification. Otherwise request only `jobs.length` URLs, in job order. Use `--force` to deliberately reimport matching images. Changed/deleted targets or mismatched source/paint evidence are not cache hits; resolve inspection errors before importing.

2. Inline the unchanged `scripts/import-images.js`, then call `ReviewImages.prepare(figma, {reviewId, runId})`. Use a unique stable `runId` for this batch; keep its returned `importPageId`. Reusing the same owned run before cleanup returns the same page.
3. Check the public `upload_assets` tool's current formats/limits, as documented in the [public tool reference](https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/). Request exactly the pending job count with `{fileKey, currentPageId: importPageId, count, scaleMode: 'FIT'}`, **without `nodeIds` and without `batchCommit`**. Save the returned JSON privately as `$RUN/urls.json`; POST every returned URL before requesting another batch.

   ```sh
   python3 "$SKILL_DIR/scripts/upload-images.py" upload --jobs "$RUN/jobs.json" --urls "$RUN/urls.json" --output "$RUN/results.json"
   ```

   This helper expects the public upload response's `uploads[].submitUrl` and the POST result's `imageHash`/`placedOnNodeId`. Check those fields against the connected tool's advertised schema; if its response differs, adapt explicitly rather than guessing URLs or hashes. The helper validates the whole batch before network activity, uses four bounded workers by default, and atomically saves per-image outcomes plus elapsed time, preserving the previous complete receipt if a write fails. It refuses existing output files, does not follow redirects, does not retry single-use URLs, and keeps signed URLs out of receipts/logs. Delete the temporary URL file after the attempt. If the sandbox blocks networking, use the environment's normal network permission mechanism for this exact command.

4. Pass the successful `results.images` to `ReviewImages.validate` with `{reviewId, runId, importPageId, images}`. It selects the temporary import page and checks actual placement nodes/IMAGE hashes against successful connector responses. It accepts only the connector-attested leaf placement, so nested annotations block validation. Retain the returned images, including paints and placement IDs.
5. In a **separate call**, run `ReviewImages.transfer` with `{reviewId, pageId, images: validatedImages}`. It selects the review page, checks current target ownership/source hashes and the full previous inspected paint array, rechecks the whole batch after asynchronous lookups, applies the verified IMAGE paints using `FIT`, and confirms source-to-paint mappings. Target dimensions and IDs stay intact; only screenshot pixel layers are locked. A changed target paint blocks the whole transfer batch before mutation.
6. Inline `scripts/review.js` to run `ReviewHandoff.inspect` and `ReviewHandoff.verify` on the review page in separate calls. After successful confirmation, run `ReviewImages.cleanup` with `{reviewId, runId, importPageId, pageId, images: validatedImages}`. It selects the review page because Figma cannot remove the active page. It loads the inactive import page, then checks live target confirmations/paints and exact imported placements before removing only that owned import page. Unexpected imports or annotations block cleanup and remain available for inspection.

Calls to `ReviewImages.prepare`, `validate`, `transfer`, and `cleanup` inline `scripts/import-images.js`; calls to `ReviewHandoff.inspect` and `verify` inline `scripts/review.js`. Follow each runtime with one method call. It returns affected node IDs. Each call selects at most one page. Split large batches/calls rather than exceeding connector limits.

On partial failure, keep successful receipts and inspect the live temporary import page before requesting replacement URLs. A timeout can occur after canvas placement. Never rerun an existing result file or automatically resend a URL. Validate/transfer successful images independently when useful; cleanup remains blocked while other content is present. Pending/failed images remain explicit.

If a screenshot tool rejects a nested node ID, use a parent frame or an export method advertised by the public server. Do not assume a particular bridge-specific screenshot method exists.

Read actual image hashes after successful commits/transfers. `ReviewImages.transfer` confirms those verified source/hash associations; when using another import path, call `confirm` with matching bundle SHA256 values. Reused confirmations need no rewrite. A pre-existing nonempty fill alone is insufficient evidence that the new PNG was uploaded. Confirmation locks only the image layer. Leave frames and markup editable.

## Original MP4 import

Use a documented connected native-video importer if available. Never send MP4 bytes to an image-only endpoint, invent `videoHash`, substitute a poster, or upload to unrelated hosting. `export_video` is not an importer.

When native import is unavailable, keep the prepared source-ratio target pending and deliver all original MP4s. Give this step: **Press Shift–Command–K on Mac (Shift–Ctrl–K on Windows), choose the MP4s, then click each matching recording rectangle to replace its fill.** Alternatively, drag an MP4 onto that rectangle's Fill swatch. Plain canvas drop can create an oversized independent layer.

After manual import, inspect each actual Media slot child. Preserve native VIDEO paints and their hashes. Match the intended source, check full framing and proportional card/target dimensions, then confirm that clip. If a separate native-size layer was inserted, fit the actual layer proportionally without rewriting its paint; fill mode alone does not resize it. Preserve human content and report ambiguous targets. Playback stays unverified until observed.

## Acceptance and delivery

Run `verify`, inspect the overview and representative screens with actual returned node IDs, and open the review in the available Figma client or return its normal file link. Record source-to-node mappings and statuses beside the per-run bundle when useful; omit temporary upload URLs. Report incomplete imports and coverage gaps in chat, without adding technical metadata to the canvas.

If the connector is unavailable, finish the local bundle and report the missing capability. No Figma import or playback claim follows from local tests.
