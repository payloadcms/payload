# Review layout

The component initializers own default styles and variables. `scripts/review.js` owns assembly and sizing; do not copy its geometry into ad hoc scripts or repeatedly override instance padding.

On a separate **Components** page, reuse or initialize:

- `create-review-cards.js`: Inner, Grouping, and Title cards. Title exposes the native `Title` text property; containers expose native Content slots.
- `create-video-card.js`: a Video card with a Media slot and matching-ratio fill target. Pass source-ratio `VIDEO_CARD_SIZE` when initializing.

Both scripts run in the Figma Plugin API context after declaring `REVIEW_PAGE_ID`. They select Components; select Design review in the later assembly call. Keep the returned component IDs and Title property key in the per-run input. Reuse compatible mains; reconcile duplicates rather than resetting customizations.

The review starts with a feature Overview Grouping Card. With a section plan, separate workflow Grouping Card instances stack below it; each contains a named overview, **Recording/Recordings** when present, and **Screenshots**. Screens wrap at the planned column count, preserving native size. Plans without sections retain the original single-group layout. Each row pairs a Title instance with an Inner instance. The Inner's Content slot contains a transparent flow, keeping media independent of the slot's inherited auto-layout.

Screenshots retain their native PNG dimensions and separate labeled frames. Only their image layers are locked after confirmed upload. Video cards use a comparable width and each original MP4's own aspect ratio. Keep full framing, no shadows on screenshot layers/wrappers, editable labels, and room for feedback. Main component styling and inherited padding remain authoritative.

The runtime retains obsolete content and reports conflicts instead of removing possible feedback. Review these reports visually. It preserves edited text, generated geometry changes, and human layers; it cannot understand comments or decide which old screens are safe to delete. Make a deliberate, narrow correction if an authorized refresh needs more than the helper can safely reconcile.

A different visual direction can be supplied by the user. Adapt the reusable mains and inspect the result; do not discard an established review to force the default.

## Generated layout behavior

Rows use horizontal Auto Layout with a fixed-width title that fills the row height. Card Content slots and caption/media groups use vertical Auto Layout; card height hugs content with a minimum that fits its title. Media collections use native Grid: fixed-width columns preserve original pixels, Hug rows accommodate caption reflow, and planned column counts control the grid. Empty migration destinations reserve intended bounds. Calculated x/y is limited to page-level positioning and conservative preservation of legacy/manual layouts. Do not replace these with hand-positioned children on new handoffs.
