# Native dialog integration experiment

Payload `4.0.0-beta.14`, base `5efb6c3beb2e67c4cc9e6ca251701de606a54fbd`, branch `codex/payload-native-dialog-integration`.

Payload workspace: `/Users/jfletcher/.codex/worktrees/payload-native-dialog-integration/payload-v4`.

Packaging workspace: `/Users/jfletcher/.codex/worktrees/modal-native-dialog-packaging/modal`, clean at exact modal commit `6fe4d41fbcd64d69f61afeaa0ca1dc6b191a56da`.

Archive: `work/native-dialog/faceless-ui-modal-native-dialog-6fe4d41.tgz`.

SHA-256: `c834598f1b1d2cbc714284ce09253b264faa69158c7d26e288c27b9824259d6c`.

The package intentionally retains version `3.0.2`. The workspace override and lockfile resolve every consumer (`ui`, `richtext-lexical`, `plugin-import-export`) to this local archive. `verify-install.mjs` compares all 36 packed build files and the manifest byte-for-byte with each consumer's installed package. The archive and installed manifest depend on `body-scroll-lock` and `react-transition-group`; `focus-trap` is absent, including from the resulting lockfile.

## Run

The dev server was left running at <http://localhost:3015/admin/custom-modal-ids>. For actual document drawers and nested selects, use <http://localhost:3015/admin/collections/posts/create> and the Related Post add button.

Restart from this worktree with the locally installed Node version required by the pinned Payload revision:

```bash
cd /Users/jfletcher/.codex/worktrees/payload-native-dialog-integration/payload-v4
export PATH=/Users/jfletcher/.local/share/mise/installs/node/24.22.3/bin:$PATH
PAYLOAD_DATABASE=sqlite SQLITE_URL=file:./work/native-dialog/a11y.db PORT=3015 BROWSER=none pnpm dev a11y
```

The fixture auto-logs in as `dev@payloadcms.com` / `test`. SQLite is local to this worktree; the dev harness seeds it at startup. `pnpm dev a11y` updates the root `@payload-config` alias and regenerates fixture types for SQLite. The current alias is intentionally left on the running a11y fixture; the incidental generated type diff was restored to keep the integration patch focused.

To reproduce installation and browser checks:

```bash
node work/native-dialog/verify-install.mjs
node work/native-dialog/smoke.mjs
```

The browser script uses the existing dev server, does not save or delete documents, and writes results, an axe report, and a screenshot to the ignored `work/native-dialog/evidence/` directory. Set `NATIVE_DIALOG_URL` when using a different port. These are local experiment scripts, not new `.spec.*` files.

To reinstall from the archive: `pnpm install --frozen-lockfile`.

## Compatibility changes

- The Payload `Modal` wrapper consumes native dialog callbacks instead of removed focus-trap options. Native opening picks the initial focus target; the existing heading-derived accessible name remains. Delete confirmation explicitly focuses Cancel via `onOpen(dialog)`.
- Popup return-focus tracking remains, using native `onClose` to select a surviving visible popup trigger when the original opener disappears.
- The provider relies on native modal background isolation rather than also applying manual `inert` / `aria-hidden` attributes. Native isolation need not appear as literal `inert` attributes in the DOM.
- `DialogModal.closeOnEsc={false}` prevents the native cancel event instead of intercepting document keydown events.
- CSS removes user-agent dialog size/margin limits, fills the viewport for existing full-screen wrappers, and makes the native backdrop transparent so existing Payload backdrop layers render once. A real drawer initially grew to 4526px; explicit block size restores its 720px viewport and internal scrolling.
- Generic `Popup` remains a consumer-owned `div` popover, including its pointer/keyboard focus policy. The existing select portal already targets its owning dialog and worked without adaptation.

Native Escape/cancel/close may close immediately. Package-requested closing can still follow its transition timing. Native top-layer order determines stacking. `modal={false}` still opens a native dialog and performs native focusing. `Modal`/`asModal` no longer expose `htmlElement`, `trapFocus`, or `focusTrapOptions`; there is no compatibility shim for arbitrary old focus-trap options. `closedby` is not implemented. Scroll locking remains separate through `body-scroll-lock` and the existing drawer policy.

## Evidence and limits

Passed: exact modal package build/lint, public type checks, 38 Chromium component tests; a 14-package Payload dependency build; final UI build/type checking; focused oxlint/stylelint/format checks; archive/resolution verification; and eight saved Chromium integration checkpoints.

`evidence/browser-checks.json` records the actual browser version and outcomes. The integration run used Chromium 153.0.8010.12, a 1280x720 viewport, default light theme, and normal contrast. It exercised keyboard and pointer opening, nested native modals/drawers, background focus blocking, native Escape, cancel prevention, return focus, removed popup openers, select portals, popup keyboard focus, viewport scrolling geometry, and delete cancellation. `evidence/drawer.png` was visually inspected.

The scoped drawer axe checkpoint found zero violations and 26 passes. `aria-valid-attr-value`, `duplicate-id-aria`, and `color-contrast` included incomplete/manual-review results; their targets are in `evidence/axe-drawer.json`. This is not a conformance claim.

Applicable WCAG 2.2 A/AA criteria assessed:

| Criteria              | Scope and evidence                                                                                                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.3.1, 1.3.2, 4.1.2   | Dialog names, roles, state, and meaningful nested interaction order; browser assertions and axe. Exact spoken output remains unverified.                                                     |
| 1.4.13, 2.1.1, 2.1.2  | Keyboard popup navigation/dismissal and reachable dialog dismissal; tested in the admin flows. Native Tab can visit the browser boundary and differs from strict cyclic focus-trap behavior. |
| 2.4.3, 3.2.1          | Native initial focus, Cancel focus, nested and popup return focus, including removed openers; browser assertions.                                                                            |
| 2.4.6, 2.4.7, 2.4.11  | Accessible dialog labels and viewport-contained drawer layout; assertions and screenshot. Focus-indicator quality and all scrolled states need human review.                                 |
| 1.4.4, 1.4.10, 1.4.12 | Layout sizing can affect zoom/reflow/text spacing. Only desktop geometry was verified; 200%/400%, text spacing, and narrow viewports remain unverified.                                      |
| 1.4.3, 1.4.11         | Existing colors are retained; axe leaves contrast review items. Dark/enhanced contrast and complete focus-indicator contrast remain unverified.                                              |
| 2.5.2, 2.5.8          | Pointer operations and dismissal may affect cancellation/target geometry. Basic clicks were exercised; drag-release/backdrop policy and touch targets need review.                           |
| 3.2.2, 3.3.4          | Selecting inside a drawer and cancelling a destructive confirmation were exercised without persisting changes. Full error/submission flows remain unverified.                                |

Remaining limits:

- Firefox, WebKit/Safari, mobile/iOS scroll behavior, screen-reader speech/browse-cursor behavior, and full production Next.js build/SSR validation were not run.
- The standalone `/modals` route returns 404 in this normal dev setup. Payload standalone/shadow-root coverage remains unverified here; the prototype's component tests cover its own native shadow-root behavior.
- Arbitrary body-level portals are blocked by native modality. Nested interactive popups must belong to the active dialog. The tested built-in select and popup already meet this requirement; arbitrary editor, plugin, or custom portals need review.
- Native `closeOnBlur` only recognizes clicks outside the actual dialog bounds. Empty-area dismissal with Payload's viewport wrappers, especially upload-from-URL and hierarchy dialogs, needs follow-up validation. Drawer close controls and tested Escape flows work.
- The existing broad accessibility suite contains assertions for literal manual `inert` attributes, heading-first focus, and strict cyclic Tab behavior. It was not rewritten or claimed passing for this breaking experiment.
- No rename was made during this integration; the separate naming discussion favored `CenteredModal` for the current `DialogModal` layout component.
