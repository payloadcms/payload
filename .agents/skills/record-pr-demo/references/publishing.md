# Publishing an Approved Demo

Read this reference only after the user explicitly approves the final local MP4.

## Verify the approved bytes

Verify the saved candidate manifest immediately before upload:

```bash
node .agents/skills/record-pr-demo/scripts/prepare-demo.mjs verify \
  --manifest /tmp/payload-pr-demo-feature.json
```

This recomputes the SHA-256 digest and file size for the manifest's MP4 and checks the saved scenario snapshot against its recorded hash. If verification fails, do not upload. Show the changed file and request approval again.

Confirm `gh auth status` succeeds. For body and comment uploads only, check that the installed GitHub CLI command supports `--attach`. If it does not, use available browser automation to attach the approved local file through GitHub's PR description editor. Use the comment editor only when the user explicitly requests a comment. If the environment cannot select a local file, give the approved MP4 to the user for manual drag-and-drop into the same destination; do not commit it or substitute a release, LFS, or repository URL.

## Publish a PR artifact only when requested

Use the [GitHub PR artifacts preview](https://docs.github.com/en/pull-requests/reference/pull-request-artifacts) with repository write access and the [CLI extension](https://github.com/github/gh-pr-artifact). Check `gh pr-artifact publish --help` for attachment and commit support. Install with `gh extension install github/gh-pr-artifact` if needed. If publishing is unavailable, report the blocker and keep the files. Never silently switch destinations.

Use the reviewed presentation title and a short description of each visible result. Pass the feature or fix manifest as `--manifest`. For a single demo omit both before options.

```bash
node .agents/skills/record-pr-demo/scripts/publish-artifact.mjs \
  --pr "$PR_URL" --title "$TITLE" \
  --manifest "$AFTER_MANIFEST" --description "$AFTER_DESCRIPTION" \
  --before "$BEFORE_MANIFEST" --before-description "$BEFORE_DESCRIPTION"
```

This verifies every take and publishes one Markdown artifact named `pr-demo`. Reusing that name updates your artifact, so include all videos intended for the new version. Leave the PR body and comments untouched.

Check that the recorded checkout actually served the demo. The feature or After take determines the commit. A clean checkout at the same commit before and after capture pins that revision, even if the PR has moved on. Dirty, changing or unknown source (including older manifests) uses `--commit ''` to avoid claiming the current PR head. If the recorded revision is stale, disclose this before publishing.

Open the returned artifact in the PR's Artifacts tab. Check its commit association, captions, order and playback of every video. Return its link to the user.

### Compare demos across commits

Publish each approved revision under the same name from the same GitHub account. Use a separate take for each revision. Reserve `--before` for two videos that reviewers should see together in one report.

To find the demo associated with an earlier commit, run `gh pr-artifact list "$PR_URL" --commit "$RECORDED_SHA"` and check the commit on the result. The list can include unassociated artifacts as fallbacks. Use `gh pr-artifact view "$PR_URL" "$NUMBER"` for edit history and add `--version "$VERSION"` to inspect a specific version. Editing the commit association also creates a version, so version numbers can differ from the number of recordings.

## Append to the PR description by default

Read the complete current body with `gh pr view <number-or-url> --json body` and save it before editing. Preserve that body verbatim, including all existing sections, links, and attachments. Append blank lines followed by this final section, keeping the video reference alone in its paragraph:

```md
## Preview

![](/absolute/path/to/payload-pr-demo-feature.mp4)
```

Write the complete combined body to `/tmp/payload-pr-body-with-demo.md`. Re-read the remote body immediately before editing; if it changed, rebuild the combined body from the latest version so concurrent edits are preserved. Do not replace an existing preview or remove existing content without explicit instructions.

```bash
gh pr edit <number-or-url> \
  --body-file /tmp/payload-pr-body-with-demo.md \
  --attach /absolute/path/to/payload-pr-demo-feature.mp4
```

GitHub CLI replaces the local reference with the uploaded attachment URL so it renders as an inline player. With browser automation, append the same `## Preview` section to the existing description and attach the approved MP4 beneath it.

## Use a comment only when explicitly requested

For an explicitly requested comment, create `/tmp/payload-pr-demo-comment.md` with a video reference alone in its paragraph:

```md
## Preview

![](/absolute/path/to/payload-pr-demo-feature.mp4)
```

```bash
gh pr comment <number-or-url> \
  --body-file /tmp/payload-pr-demo-comment.md \
  --attach /absolute/path/to/payload-pr-demo-feature.mp4
```

## Verify and clean up

For body uploads, re-read the PR description and confirm the saved existing body is intact and the final `## Preview` section contains the uploaded attachment in its own paragraph. Open the PR and confirm the inline player renders at the bottom of the description. For an explicitly requested comment, verify its player in that comment instead. Do not treat a successful command exit as sufficient proof.

After verification, remove temporary body snapshots, combined body/comment files, scenario, plan, raw WebM, and recording-only fixtures. Preserve the approved MP4 and its take-specific `.scenario.mjs` snapshot until the upload and rendering are confirmed; keep the script available alongside any retained video. Remove these review artifacts afterward only if the user does not want to keep them. Check `git status --short` and confirm no recording artifacts or temporary config changes remain.
