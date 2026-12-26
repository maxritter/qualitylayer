# Approved standalone public artifact sharing

**Replaced 26 December 2026 (Max)** by `share-and-open-contract.md`: Share makes a link at ShipStatic and Open shared opens it. Nothing below is built.

**Retired 11 November 2026 (Max).** Every `qualitylayer.dev/s/<id>` link now opens one "This shared link has been retired" page; the site's guest surface below (`docs/site/src/pages/Shared.tsx` and its standalone guest component) is deleted. `/api/share` keeps answering older Apps. The App's Share dialog left with the local-first removal; its shared-artifact viewer was deleted on 21 December 2026.

Max approved the corrected public App/Guest direction in call_f2c4e88af5214f50b302bf24968518a6. The frozen correction map and target-preservation delta supersede earlier prototype auto-retarget behavior. Existing private Team and workflow publication remain separate paths.

A project artifact's Share dialog offers Outside link and Team. Outside link uses the actual injected project API and the selected native page paths, never a global live fallback for demos. URL and Copy come first; page choice prepares an exact frozen preview. Preview and Details are optional. Update/Create use the prepared token; source drift requires Refresh preview. Unknown creation has no invented address or automatic allocation; Create another link is an explicit recovery. Initial focus is the dialog title.

Recovering an initial link-status failure restores the published page set when the person has not changed it. A page choice made before or during recovery stays selected; a late status response cannot replace that draft or its prepared preview. Refresh does not publish or allocate a link.

After decryption, a standalone artifact is its own guest surface with safe HTML or fixed PNG artboards and feedback, never workflow tabs or task approval. Whole artifact is the default target. Give feedback names an explicit page; browsing retains that target and typed words. Only Clear or Give feedback changes it. Feedback binds the public page ID and frozen content revision. Errors retain inputs, names and target; receipts promise no immediate agent reply. Unknown, gone, missing-key and unreadable states stay neutral until kind is known.

Source consumers: src/ui/artifact/ArtifactCollaboration.tsx and PublicArtifactLinkPanel.tsx; docs/site/src/pages/Shared.tsx and its standalone guest component; src/ui/artifact/SharedArtifacts.tsx and the existing sharedArtifactHtml pipeline. Root owns final coverage and generated exports.
