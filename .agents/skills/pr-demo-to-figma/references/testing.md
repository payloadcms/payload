# Test with an existing recording

Use an existing reviewed MP4 as the fixture. No server or new recording is needed for media preparation. Keep real recordings, plans, bundles, and reports outside the reusable skill; synthetic tests below contain no personal paths or Figma IDs.

## Portable regression tests

```sh
python3 -m unittest discover -s "$SKILL_DIR/tests" -p 'test_*.py'
node --test "$SKILL_DIR"/tests/*.test.cjs
```

Python integration tests generate a tiny video with ffmpeg and exercise the real CLI: hashes, unchanged originals, native PNG dimensions, measured crops, invalid timestamps, version compatibility, state gaps, multi-clip plans, overwrite refusal, and changed bundle bytes. Dependencies missing from the host are reported as skips; a skipped suite is not a pass.

JavaScript tests run the production runtime against a stateful Figma API boundary fake. They exercise first assembly, stable reruns, linked instances, designer text/geometry and manual layers, component styles, changed source bytes, confirmation mismatches, native-video preservation, obsolete content, semantic section membership, wrapping, explicit regrouping with preserved fills/markup, and read-only verification. The fake is not Figma's renderer, native-slot engine, uploader, or video player.

## Replay one of your recordings

1. Inspect the recorder manifest, scenario snapshot, and native-size frames. Choose two or more useful settled states and measure website bounds for that exact clip. Write the plan from [automation.md](automation.md).
2. Run `prepare` into a fresh temporary directory, then `verify`. Check the copied MP4 hash equals the source. Open every extracted PNG at readable size; confirm the crop excludes recording chrome and retains website menus/navigation. Check the timestamps show distinct intended states.
3. Run the regression suites. The real recording validates extraction/provenance; the API tests validate deterministic refresh behavior. These are separate kinds of evidence.

For a fresh-agent usability trial, give an agent the skill path, existing recording/manifest, an output directory, and a concrete task to prepare the local bundle. Check whether it can follow the contract without ad hoc implementation or a destination request. A local preparation trial must not create a Figma file or claim import/playback.

## Live acceptance, when a Figma handoff is requested

Use an explicitly chosen disposable review destination. Assemble, inspect in a separate call, upload PNGs, confirm actual fills, and verify. Add a manual annotation, edit overview text, and customize a main component. Rerun the same plan and check that root/media IDs and those edits survive without duplicates. Change one screenshot source under the same logical ID: the old fill must remain until replacement is confirmed. Check obsolete content is reported rather than deleted.

Test native MP4 import only through an advertised importer or the manual matching-fill step. Verify full framing, proportional sizing, each clip's independent status, and observed playback. A local mock pass is not evidence of these live behaviors. Skill maintenance alone does not authorize this external acceptance run.

For section migration, build containers with `apply`, call `relocate` separately, then `apply` again after slots settle. Verify every selected media ID appears once in its intended section, pixel sizes/fills remain intact, manual content stays visible, and a subsequent same-plan rerun creates no nodes.

Native-layout regressions check caption-driven reflow without rerunning the renderer, column-count changes with stable media, reserved empty destinations, manual-layout preservation, and normalized Hug-track readbacks. Upload tests check whole-batch source preflight, exact job ordering, partial network failure without retries, receipt secrecy, full-paint transfer preflight after asynchronous lookups, inactive-page loading, and cleanup refusal around annotations present before or after validation. Receipt recovery tests inject a disk write failure and require the previous complete snapshot to survive. Component reuse, hidden selected screenshots, ambiguous fills, and scoped section growth also have regression coverage. The fake is intentionally limited; use a small live fixture before a full new file.

For live acceptance of the import helper, upload two existing source PNGs through the temporary import workflow. Confirm the actual hashes and target dimensions/IDs, remove only the owned temporary import page, then verify a renderer rerun has zero creates, mutations, conflicts, or moves. Retain elapsed-time receipts beside the run, never signed upload URLs.

Cache regressions run real cold/warm preparations into separate fresh bundles, change timestamps/crops/source bytes/extractor code, damage cached PNGs/receipts, and bypass caching. Reuse never removes validation of manifests, crop evidence, original bytes, or bundle PNG decoding. Upload planning tests require matching live confirmation evidence and native dimensions, reject corrupt local PNGs, and cover explicit forced reimports. A live unchanged review should plan zero upload jobs and create no temporary import page.
