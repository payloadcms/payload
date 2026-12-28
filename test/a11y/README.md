# Admin accessibility tests

## Run

```bash
pnpm test:a11y --workers=1                         # Workflows and scanner validation
pnpm test:a11y:report                             # Workflows, scanner validation and report
pnpm test:a11y --grep 'Relationships and drawers'  # One workflow
pnpm test:a11y:audit --workers=1                   # Original audit only
pnpm test:a11y:audit --grep '2.4.3'                # One audit criterion
pnpm test:a11y --grep 'Focus Indicators Test Page' # Scanner validation only
pnpm test:a11y:screen-reader                      # Guidepup; configured OS required
```

Commands start the a11y app and reset/seed its fixtures. Set `PORT` if needed.
`pnpm test:e2e a11y --audit` is equivalent to the audit command.

## Suites

- **`e2e.spec.ts`**: standalone modal and admin workflows with keyboard, focus and axe checks.
- **`WCAG.audit.spec.ts`**: tests for validation of audit findings, grouped by WCAG criterion and ticket. Explicit command only; excluded from normal CI.
- **`focus-indicators.e2e.spec.ts`**: browser tests validating the shared `checkFocusIndicators` scanner against deliberate good/bad fixtures; runs alongside the workflows.
- **`screen-reader.spec.ts`**: separate VoiceOver/NVDA verification; excluded from normal CI.

CI runs both E2E specs on Next.js and TanStack Start when `needs_a11y` matches UI, frontend logic, or relevant dependency/test-infrastructure changes.

## Workflow results report

Each framework runs two shards with one worker and a separate database per runner. The editing shard covers document editing, complex fields, relationships and media. The other shard runs all remaining workflows and scanner validation. New workflows run on the second shard by default.

Each shard publishes a summary and downloadable Markdown with workflow results, trigger files, axe checkpoints, retries, failures and an evidence link. Scanner validation is listed separately. Artifacts are retained for seven days.

Tests are counted once; axe totals use the final attempt. Skipped tests or steps are incomplete, and missing reports are flagged.

### Run locally

Install the pinned tools and dependencies, then run `pnpm build:core` before the first run.

```bash
pnpm test:a11y:report
pnpm test:a11y:report --grep 'Relationships and drawers' # One workflow
PAYLOAD_FRAMEWORK=tanstack-start pnpm test:a11y:report   # Other framework
```

These run real tests in development mode; CI uses production builds. Each run saves a Markdown report in `.temp/a11y-reports/` and prints its full path, including on failure. Filenames use a UTC timestamp and framework, e.g. `2026-10-28T15-55-12-123Z-next.md`. Open the file in your editor's Markdown preview.

Test the reporter: `pnpm exec vitest run --project unit .github/scripts/a11y/report.spec.mjs`.
