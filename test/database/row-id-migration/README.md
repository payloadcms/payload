Written with AI

These initial migrations and JSON snapshots were generated from the `3.x` checkout at
`0fde8417deac1e15cfff527abd5eaefb1e1f0a51` (Payload 3.94.2).

The checkout used copies of this branch's `test/database/getConfig.ts`, `shared.ts`,
`seed.ts`, and `collections/WriteInput/index.ts`, with the v3 `buildConfigWithDefaults`
and SQL adapters. The redundant explicit `categories._status` field was omitted:
v3 adds that field automatically, and keeping both declarations produces an invalid
PostgreSQL enum with duplicate labels. The resulting status options are unchanged. Each adapter's `payload.db.createMigration` generated its fixture.
The schema was initialized with `disableDBConnect: true`; no v4 schema builder was used.

The integration test applies the committed v3 migration, creates the adapter's
`row-ids` predefined migration from its snapshot, and runs the generated migration
through `payload.db.migrate`. Its new snapshot records only the row-ID conversion;
unrelated v4 schema changes remain for a separate normal migration.
