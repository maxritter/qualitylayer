# Code Review proposal contract

## Review before committing

In Implement, the review-first timing uses the existing Code reader on the task’s uncommitted diff. Show the checked file set and Git base. The owner can request edits, choose a manual Git commit, or authorize committing the reviewed diff and starting Verify. Keep commit controls in view on phones and start in Unified there. File selection remains available through the Files control.

Project checks are evidence on the uncommitted diff. A source or base change expires the decision. The updated diff needs passing project checks and fresh approval. Commit manually keeps the same task scope and matches the actual Git commit before Verify. An overlap blocks a commit until unrelated edits are separated. The native terminal presents the same decision without a takeover. Independent Verify checks the resulting commit. Push needs its own authorization.

## Reading workflow steps

Opening a step reads the latest check results. Only failing checks need a revision comparison for exceptions. A finished task displays its recorded approval without comparing unrelated changes made since then. Verify uses the same scoped file inventory as Files for the walkthrough. Opening a step does not calculate the full checkout patch.

## Opening from a stage

Since 27 December 2026 Code is one tab after the steps, the same from every stage; it takes the place of the switch described below. Until the person chooses, a diff column under 860 px is unified and a wider one split.

Approved by Max on 23 December 2026; the Workflow model's `code.html` shows it. As soon as a file has changed, every stage carries a switch: Progress and Code while agents work, Result and Code at a stop. The same switch stands in this viewer's header, and its left side returns to the stage. One read of the change serves the switch, the list and the viewer. The file the person opened stays as it was; a line names how many files have a newer version, with Show newest. A read that finds a changed revision takes the newest one instead of failing again. A file shows one difference from the start of the task to now; another person's or session's edit in between stays its own part. A commit of the same text keeps the Viewed mark.

A comment on a line goes to the builder at once while agents work and is kept for its next step. At a stop it waits and goes back with the decision. For a reviewed pull request the viewer reads the exact reviewed range, with each drafted comment on its line.

## Large saved histories

The Files card and Review inventory read owned file/version metadata without generating every saved diff. Judged committed versions use bounded literal-path tree reads at pinned immutable revisions, shared only within one authority evaluation. Mutable ownership, working-tree and final-review evidence stay fresh; loose judged bytes retain their filtered-source checks. All retained owned versions keep their identities, source access, comments and aggregate Viewed semantics. Unmeasured line counts remain unknown and are omitted; they never appear as zero or as an unrelated large-file warning.

Opening a file reads its exact immutable parts in bounded pages. Each page retains the existing 128-diff-process and 4 MiB saved-source-read limits; the next page binds the same file revision and resumes after its last part. A changed revision asks for a fresh read rather than mixing versions. A single file with more than 128 versions remains readable through these pages. No whole-branch fallback, dropped old history, new poller or global cap increase is introduced.

An assigned whole-tree review reads the reviewed commit and build base, and the grouping reads Changed files.

## Approved task-change tracking · 26 October 12.4

Max approved the minimal tracking direction in call_b3dc8705481e4b1b810d82e71f6437aa. A file has one Viewed mark covering its aggregate of all ordered task-owned change parts. Diff shows every part, including repeated paths and earlier rename paths. Each part's quiet file-version action opens its exact source; Full file offers the existing concise Version choice. New line feedback carries that part's stamp. Unstamped historical feedback stays available under Details when several parts make its line identity ambiguous; it is never assigned to one arbitrarily.

Normal views remain files, code and Viewed, with existing Unified/Split, One/All, Diff/Full file, keyboard and Markdown/source controls. Technical scope, pending paths and historical-comment context are optional Details. Ask for review names captured working files excluded from its push. A changed file says “This file changed. You're viewing an earlier version.” Read failures offer Retry/Back and leave Finish disabled; failure is never represented as an empty successful change. This describes local task-owned records only and grants no new sharing, source or publication authority.

Local-only history can describe an edit that is already in a commit; it is not synonymous with uncommitted code. Ask says only that some saved history stays on this computer, while the actual branch push can contain other work. Only workingFiles are described as uncommitted files omitted from that push.

Max explicitly approved all displayed designs on 25 October 2026, including the bulk-unviewed and labeled-icon refinements. His final requested cleanup removes the redundant visible All files / count row; both bulk actions, icons and the approved outside Review remain unchanged. The independent Opus5.5 review is complete and its six findings are corrected. The approved source implementation is now connected; candidate/native release qualification remains separate. Four complete illustrative files support the reading modes; neither their contents nor the prototype actions are real task evidence, approvals, sends or pushes.

The source dossier is `qualitylayer/dist/qualification/e2e-20261025/review-ux/source-findings.md`. The final handoff is `qualitylayer/dist/qualification/e2e-20261025/review-ux/handoff.md`.

## States to review

Use page `review-files.html`, section `review-files`, for the default diff, `?state=markdown`, `?state=source`, `?state=file`, `?state=finish`, `?state=changed` and `?state=unavailable`. Use section `review-artifact-actions` for `?state=outside`, `?state=artifact-reconciling`, `?state=artifact-current`, `?state=artifact-conflict` and `?state=stale-review`. In the stale state click Approve once to see the refreshed disclosure, then inspect before approving the current Review. Add `&sidebar=open` to exercise the actual narrower content column. Check 1280 and 390 widths in both themes. Teammate/public fixtures use `&as=teammate` and `&as=public`.

Viewed records reading progress at a file revision. It never grants final workflow approval. Bulk actions capture the displayed filtered set; marking remaining files and finishing returns to Review. Explicit Previous/Next follows canonical slice/file order. Tree arrows stay inside tree navigation. Diff/Full file and Markdown Source/Rendered share a revision; removed-line comments remain accessible in Diff.

Bulk reading progress is reversible. The file tree offers both Mark viewed and Mark unviewed without a redundant scope/count row. The filter input and each action’s accessible name identify whether the scope is all files or filtered files. Each action applies to the captured scoped set; files outside a filter retain their marks. An empty set disables both actions, all-viewed disables Mark viewed, and all-unviewed disables Mark unviewed. Slice checkboxes retain their mixed state and reversible toggles. These controls reuse the same mark update path and neither approve nor alter the file revision. Every reading-mode segment retains its text label with a decorative existing App icon. No shared Seg/Icon component or dependency was changed. Current refinement screenshots and verification are in `qualitylayer/dist/qualification/e2e-20261025/review-ux/model-refinement-handoff.md`.

Max's latest explicit scope supersedes the old terminal-only instruction: a ready task owner can approve or give feedback in the App while the agent stays outside. This does not depend on native-question registration, force a takeover or grant task approval to a teammate or public viewer. Three unverified items remain unverified disclosures. A genuinely changed Review refuses the stale click and presents the current disclosure while preserving the current page, feedback and Viewed progress. The person then explicitly approves that current Review. No extra Confirmed step is introduced.

The current numbered decision or its overview does not control approval visibility. Keep the existing final actions visible while an optional item is selected, in the App and with the agent outside. Required human confirmations, current-gate and disclosure checks, and an in-flight save still determine whether approval is ready; opening Finish review records no answer or approval.

Routine artifact reconciliation belongs to the agent. Updated, already-current and reconciling states offer a read-only Compare. There is no blind Fold anyway action or separate routine fold approval. Only an actual conflict in the person's intended result asks for their decision. Comparison excerpts are explicitly illustrative; production requires exact source/candidate revisions, including shared files.

## Primary sources and boundaries

- [GitHub review documentation](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/reviewing-proposed-changes-in-a-pull-request): per-file Viewed progress and change invalidation, separate review submission. No documented bulk Viewed behavior was found; the bulk control is this proposal.
- [GitHub keyboard shortcuts](https://docs.github.com/en/get-started/accessibility/keyboard-shortcuts): documented shortcuts and character-shortcut accessibility.
- [GitHub non-code files](https://docs.github.com/en/repositories/working-with-files/using-files/working-with-non-code-files): source/rendered prose and source-line context.
- [Public GitHub Desktop diff source](https://github.com/desktop/desktop/blob/development/app/src/ui/diff/index.tsx): diff kinds and old/new content.
- [Official GitHub PR extension file node](https://github.com/microsoft/vscode-pull-request-github/blob/main/src/view/treeNodes/fileChangeNode.ts) and [PR model](https://github.com/microsoft/vscode-pull-request-github/blob/main/src/github/pullRequestModel.ts): Viewed state and distinct file/diff actions.
- [Public Primer TreeView](https://github.com/primer/react/blob/main/packages/react/src/TreeView/TreeView.tsx): leading actions and scoped keyboard navigation.
- Read-only Pilot Shell inspiration: `console/src/ui/viewer/views/Changes/DiffPanel.tsx`, branch `11.x`, offers Split/Unified, Wrap and Single/All; review mode forces Single. It does not establish a rendered-Markdown design. No install, update or branch write was performed.

Private GitHub.com PR implementation was not available or inspected. Full production source reads, deleted-before-side content, comment anchors, sanitizer policies, backend owner authority and performance still require implementation and qualification.

## Verification receipts

Packed canonical App Model checks used isolated Playwright and a private localhost fixture server, without building the shared product binary.

- 42 passed.
- 23 confirmation checks passed after the terminal-provenance and phone-layout corrections.
- 4 final stale-disclosure cases passed, both themes and desktop/phone. These preserve feedback and Viewed progress, show the current disclosure, and require a second explicit approval without registration or takeover.

Screenshots sit beside those reports. Default, Markdown, outside approval and Finish views were visually inspected across the recorded themes and widths. These checks are prototype evidence, not independent design approval or production E2E qualification.

A fresh review was made. Its result and corrections are recorded below; Max explicitly approved all displayed designs on 25 October 2026.

Update: the coordinator's fresh native Opus 5.5 review completed at `/tmp/qualitylayer-review-ux-opus55-review.md`. Its six Quality findings were corrected in one model-only resolution pass. See `qualitylayer/dist/qualification/e2e-20261025/review-ux/review-resolution.md` for each finding, the current ten targeted checks, source hashes and explicit remaining gaps. Max explicitly approved all displayed designs on 25 October 2026; no second independent review is claimed.

## Source implementation and composition

Max’s approval is recorded on25October2026. The source keeps the established six-band order from DESIGN.md: Your Move precedes the document Gist. The focused page starts with contextual Gist content for reviewing these controls; it does not require moving the shared StepPage composition. The coordinator’s fresh actual-App Opus judgment approved retaining that established order.

The owner’s real mandatory Review confirmation uses the existing I confirm control even with the agent outside. It records the current human-only point in Review while checks or a fix round are still pending; opening the final approval gate is not a prerequisite. The current point digest is always required. When a pending final gate exists, a stale opening is still refused. This is not uncertainty acceptance: unverified checks remain unverified and have no separate Confirmed/Accept step. The final approval sends the visible disclosure identity atomically. Ordinary outside questions and actual required decisions are preserved. The actual App fixture now requires an explicit person confirmation before final approval; it never silently confirms a human-only point.

Saved acceptance metadata is not approval authority. The person's final App approval always includes the exact displayed disclosure identity when one is present, even if an older saved acceptance is shown as accepted. The server still requires its current opening, source and disclosure identity; a stale Review refreshes for reading and another explicit approval. No archive/restart or separate acceptance step is required to replace an obsolete acceptance fingerprint.

The existing Take it back action withdraws a requested fix until its scoped checker starts. A commit by this or another session does not remove that choice. Withdrawal preserves committed code and all check records; it neither marks changed code verified nor approves the task. The current verification and final Review boundaries still apply.

The same final decision works in the agent's chat: the canonical question explicitly asks to take the disclosed unverified work as it stands and approve. Its existing gate identity binds the exact disclosure shown in Review, and the native or typed answer must pass the existing human-proof and freshness checks. The decision records acceptance and approval together. A plain legacy question or stale answer never acquires acceptance of a newer disclosure, and required human confirmations still precede approval.

A final approval transport question remains represented by the main Review action after the same gate is approved, changes are requested, or its decision is settled. A delayed question snapshot must not briefly recreate an actionable Approve/Request changes card beside the saved decision. Classification retains the final target, absence of a genuine item question, and the existing matching gate identity; it does not depend on whether that gate is still pending. Questions for a different gate and real item questions remain visible. This changes presentation only, not the backend approval authority or decision record.

The adopted simplified Review preserves a genuine person-only question explicitly escalated from a review finding through the existing question card. It restores no item queue or required screenshot/outcome questionnaire. Final approval stays in the header and does not depend on answering an unrelated question. The current body owns the only code-review entry; the question card does not add another one. Answered questions remain available in the task's existing history and records.

The Code row excludes task documents and folded generated files; the Gist labels its broader count total files. Full source uses the task-owned path, exact stamp and old/new side. A stale/missing identity is unavailable, never replaced with current arbitrary working content. Markdown uses generic marked rendering and the shared reader sanitizer, escaping raw HTML and omitting source media; line comments stay on source.

Generated Review and pull-request descriptions use the same registered task-change projection as the App. Their commit count covers registered commits with implementation or product-documentation changes, excluding task-record-only commits. Other workflows' commits and file metadata do not change this Review. Legacy tasks without receipts retain their existing code attribution while excluding task-record-only commits from the count. Historical build timelines remain intact.

Full file binds a working side's revision to its inventoried regular-file identity and the descriptor actually opened for the bounded read. Replacing a directory or briefly routing a path through a symbolic link cannot substitute another inode's bytes, even when the original path is restored before the request finishes. Ordinary dirty, staged, added and renamed files remain readable at their current revision; deleted and original sides use their exact base blob. Source output limits apply to both subprocess streams, and a failed bounded read stops and reaps its owned subprocess before returning.

Artifact status is read-only in final Review. A current preview supports Already current; Updated in this task additionally requires the latest matching task history receipt. Differences without a receipt say agent update/reconciliation pending. Existing standalone artifact-library save/fold authority remains separate. Compare reads the current canonical and draft pages through existing guarded artifact routes; it grants no approval or fold authority.

Source evidence and current limitations: qualitylayer/dist/qualification/e2e-20261025/review-ux/source-implementation-handoff.md.

Line annotation identities read the numeric suffix after their final colon directly; they do not repeatedly search a potentially long file path for trailing digits.

Escape closes the code workspace when a Viewed checkbox has focus; text editing retains its existing handling. A Look here jump whose exact human item is not drawn lands on the labelled Review decision queue through the existing Your turn section fallback, with keyboard focus following the jump.

The actual-source independent judgment is recorded in review-ux/actual-app-opus-handoff.md. It explicitly approved keeping DESIGN.md’s six-band order. Its human-only fixture finding was repaired by adding the existing required confirmation record to the demo queue, removing automatic fake confirmation, and requiring an actual I confirm click; the broader file count is labeled total files, while the Code row explains excluded task documents/generated files. Latest actual App and adopted sidebar receipts are recorded in source-implementation-handoff.md.

While a task is in Implement, the task’s Commit timing control can change when its next changes are committed. Already recorded commits stay with the task. Any open diff decision is cleared until the agent runs the checks and prepares the next change.

Project check results and the paths outside a precommit review use the App's shared disclosure with its chevron and native keyboard behavior.

## From the page to its code and back · 23 December 2026

A part of a drawn page that names a changed file carries a Code tag with the file's name; a click opens that file here. The file's header leads back with Shown in the result, or Shown on the page before the result exists (`stop-states.html?state=code`).

An open finding reads "agents are on it" while agents work on the change, "needs you" where a decision takes it and "open" where nobody works on it (`?state=fixing`, `?state=finding`).
