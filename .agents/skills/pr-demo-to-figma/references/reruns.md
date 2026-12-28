# Resolve and refresh a related review

Resolve the destination from the current conversation or an explicit Figma link, then inspect the live file. Match feature/PR and UI purpose, not clip title. Related new clips update the existing review; distinct features or an explicit request can justify another review. Ask if multiple semantic matches remain or an expected previous link is unavailable. Do not create a persistent registry.

Reuse the file, page, root, local mains, and existing generated node IDs. `ReviewHandoff.apply` stores semantic keys and previous generated values on its live nodes using shared plugin data. This is ownership metadata within the review, not a separate feature-to-file database. Stable plan IDs are essential: change source bytes while keeping the same ID for the same logical screen/flow.

The helper updates a property only when it still matches its previous generated value (or already matches the requested value). It preserves designer changes and reports conflicts. It keeps unrecognized human layers and obsolete generated content. Confirm new media uploads after inspecting actual paints; a stale receipt does not override a manually replaced native video.

For interrupted runs, re-read the live tree and resume with the same plan IDs. A local receipt is optional. `inspect` must run separately from `apply` because native slot operations can change descendant IDs. Re-request upload URLs only for outstanding targets.

Legacy reviews created before ownership metadata require inspection. The runtime refuses an untagged root and duplicate owned roots. Do not pass `create:true` as a workaround or blindly tag legacy content as generated: that could overwrite edits or orphan comments. Compare the existing hierarchy with the intended plan and make a narrow, reviewed migration preserving IDs and user content. If ownership cannot be established, leave that content intact and report the specific mapping conflict. No full-file clear or duplicate-file refresh.

Before removing an obsolete screen or clip, inspect nearby markup and comments and establish that removal is within the requested change. Retention is the automatic default.

For sectioned reviews, preserve section IDs and recover membership from the live section/flow ownership metadata when a local plan is unavailable. An intentional regroup uses apply → relocate → apply in separate calls; keep media IDs stable and re-resolve the changed hierarchical paths. The underlying media and markup are moved intact. Ordinary same-plan refreshes keep their settled node IDs.
