---
name: extract-core-fix
description: Extract an independently useful core bug fix from a feature or integration PR into its own PR, with regression coverage in the owning suite.
---

# Extract a core fix

Use this when a change in a larger PR fixes a bug that is useful on its own. Keep the larger PR's behavior and tests intact while the fix is reviewed separately.

## Find the boundary

- Compare the source PR with its base and identify the smallest core behavior change that stands alone. Inspect callers and adjacent edge cases before copying a patch; the source PR may only cover the path that exposed the bug.
- Put the regression test in the suite that owns the core behavior. Keep feature-specific integration coverage in the original PR. Prefer an existing test config and follow the repository's test conventions.
- Check whether the fix applies to other maintained branches. Follow the repository's PR rules and the user's requested PR scope; explain a branch-specific choice in the PR description when needed.

## Extract and verify

1. Create a separate branch from the intended base. Copy only the core fix and its owning-suite tests. Avoid unrelated changes from the original PR.
2. Make the regression fail against the unmodified core code, then restore the fix and make it pass. Run focused neighboring tests and any relevant type or lint checks. Check that the extracted diff has no feature dependency.
3. Prepare a short PR description that explains the bug and behavior. Follow repository title and PR conventions. Push and open the PR only when the user has authorized that action.
4. Leave the duplicate core patch in the original PR while the extracted fix is pending. Tell reviewers about the temporary overlap and the merge order. After the fix merges, rebase the original PR and remove the duplicate patch and owning-suite tests; keep its feature-specific integration test.

Use independent PRs for this workflow. Do not register a stack merely because the original PR will later rebase onto the fix.
