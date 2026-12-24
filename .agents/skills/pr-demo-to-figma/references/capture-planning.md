# Direct capture for a Figma handoff

The Figma handoff owns **what needs to be reviewed**. `record-pr-demo` owns **how the UI is exercised and recorded**. Plan the handoff before choosing or creating its source media.

## Set the review scope

For a feature or PR handoff, inspect the relevant request, UI changes, and available test configuration. Identify a small set of distinct states that explain the feature and expose meaningful design decisions. Include alternate control settings when they change visible content, actions, warnings, or confirmation behavior. Include relevant loading, disabled, failure, or responsive states when they matter to this scope. Avoid an exhaustive combination matrix or extra screenshots that show no meaningful difference.

An existing recording is evidence to compare with this plan, rather than the definition of the plan. A focused bug-fix clip may be suitable for that fix while leaving feature-level states uncovered. Check the scenario and actual video before declaring a state covered; a visible control is not evidence of its alternate state.

For a request restricted to specific existing media, preserve that scope. Record uncovered states as gaps and describe the additional capture needed. Do not start fresh capture outside that request without authorization.

## Give the recorder a capture brief

Write a short brief in the temporary output directory before recording. Include:

- The feature's purpose and requested review scope.
- Each required state, an editable label, and the visible evidence that distinguishes it.
- Which states already have usable media, including source provenance and UI version.
- The remaining interaction path, with explicit branches or control settings that must be exercised.
- A suitable existing test config, disposable fixtures, and the intended finish/cleanup state.
- Any requested viewport or theme variations; otherwise retain recorder defaults.

Read the repository’s `.agents/skills/record-pr-demo/SKILL.md` and use its local capture workflow with this brief. Keep its gesture rules, fixture isolation, validation, presentation, artifact hashing, and review requirements. Do not modify the recorder or invoke its GitHub publishing workflow as part of a Figma handoff.

Make every required state observable in the scenario with an assertion and a settled pause suitable for extracting a readable frame. Reach alternate states through real interactions. Use a concise recording that covers a coherent flow; use targeted supplemental captures when combining independent branches would make the walkthrough confusing. Carry all selected complementary clips into the recording row and final response; the most recent supplemental clip does not automatically replace other valid flows. Do not hide a missing state by choosing more timestamps from an unchanged screen.

Necessary local capture is included when the user requests a feature/PR handoff. Reuse suitable existing media first, and capture the gaps in the authorized test environment. Resolve genuine access or scope blockers with the user; do not silently move capture to another environment or replay unreviewed data effects.

## Verify coverage before assembling

After capture, inspect the actual media and match each required state to its verified source and timestamp or screenshot. Scenario assertions help, but a state can still be missing or unreadable in the encoded result. Select extraction timestamps from the verified recording, not estimated scenario timing alone.

If a required state was missed, make a targeted correction or supplemental capture within the same authorized scope. Stop when the required coverage is supported, or when a remaining gap is blocked or outside scope. Report any unresolved gap explicitly rather than presenting a partial set as complete.

Keep coverage mapping and per-screen provenance with the current run's local artifacts when retained, outside the reusable skill and checked-in repository content. Future reruns can use the conversation and live Figma file without requiring those artifacts. Extract website-only screenshots and assemble the Overview, Recording, and Screenshots rows using the normal layout workflow.

Show every selected final recording inline in the Figma handoff's final response, each with a descriptive label and clickable MP4 file link, even if the recorder already showed it during capture review. This orchestration does not change video-upload capabilities: if native MP4 import is unavailable, prepare a matching labeled area for each clip and tell the user where to import it, separately from reporting capture coverage. Keep all delivered files available for that step.
