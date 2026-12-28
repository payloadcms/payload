---
id: pr-scope
name: PR scope
mode: warning
---

Determine the PR's purpose from its title, description, linked issues, and diff.
Pay particular attention to `feat` PRs. For stacked PRs, evaluate only the changes
introduced relative to this PR's base branch.

## What to flag

Flag changes that serve a separate purpose and could ship independently without
affecting the intended work. Look for cases like these.

- Unrelated bug fixes or behavior changes.
- Refactors that have value on their own and aren't needed for this PR.
- Opportunistic cleanup, renaming, or formatting across unrelated code.
- Dependency updates unrelated to the intended change.
- Additional features outside the stated scope.

## What to keep together

- Refactors needed to implement the intended change.
- Tests, documentation, translations, and generated types that support it.
- Small incidental changes that would take more effort to separate than to review together.

## Reporting

Pass when there's no meaningful opportunity to split the PR. When uncertain, pass.

Fail only when you can identify a concrete, independently valuable change.
Report each such change once. Name the relevant files, explain why the change
can ship separately, and suggest a focused PR title.
