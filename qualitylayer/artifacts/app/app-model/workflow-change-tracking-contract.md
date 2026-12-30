# Passive working-change tracking — proposal for 12.4

## Minimal everyday interface

Max rejected the explanation-heavy presentation on26October. The normal App shows files, code and the familiar Viewed control. It does not expose patch-part counts, evidence terminology, duplicate file totals, local tracking explanations or persistent limitation banners. One quiet **Details** control holds diagnostics, source/context information, privacy, retention and clear; it lives in the code viewer's file tree, and the Files card has none (Max, 9 November 2026: its "not attributed to this workflow" lines were noise there; the data stays for the viewer and Ask for review). Unreadable changes and changed files retain brief meaningful recovery messages; consequential actions such as Ask for review disclose omitted uncommitted files at that action. Exact file-version selection remains available through a small file-header control and the Full file selector. This presentation changes no authority, capture eligibility, source membership, freshness or aggregate Viewed semantics below.

Approved12.4behavior. Max approved the simplified design after the independent review and his requested reduction of everyday metadata. Implementation and source/native verification must match this contract before the change is described as built. Earlier frozen design/review packets remain historical evidence.

## One projection, three surfaces

Verify recovery keeps these ownership boundaries. Proven amended history can use the existing fresh full-working-tree judge with current HEAD and an explicit recovery note; that assignment does not claim committed task ownership or rewrite receipts. Out-of-order registration and an old commit becoming an ancestor do not themselves invalidate that proven recovery. Doctor distinguishes stage consistency from unavailable committed proof. Actual judge-admission state failures replace the previous refusal in the existing activity status; ordinary command-line argument mistakes remain excluded. The App gains no new control, layout, error storage or receipt-management action.

Feature/Bugfix workflows use one verified projection in the right Files sidebar, the top Changes entry and Code Review. Chat uses this same task-owned projection in its Changes entry and code viewer, without requiring a Plan or build baseline. It combines registered task commit patches with successful, replay-verified native file operations bound to that task. A path named in the Plan, a branch, a timestamp, a whole-turn tree or a post-edit content hash is not ownership evidence. Taskless repository views retain their repository semantics; an older Chat with no verified records never falls back to a branch-wide change.

The main count includes unique paths with verified recorded parts. Each part internally retains committed or uncommitted/local provenance; that bookkeeping is available through optional Details rather than added to everyday headers. The example contains two committed paths and one additional local new test whose native Write operation is verified. meter.ts also has a local working part. Unsupported shell edits, ambiguous overlapping writes and missing/stale records remain in optional diagnostics, with a compact unavailable/changed indication when relevant. They remain on disk. An unreadable scope has an unknown count, no classified candidate list and no finished/empty review result. Retry and Back remain available. A bad task ID or foreign path never falls back to the checkout.

Single-file Diff shows every own patch part, including A1 and A2 separated by another workflow's commit and an additional working operation. It never silently picks the first matching path. Full file and line comments use the selected part's exact source basis. Full source is offered only when retained old/new source exists and validates, never reconstructed from the current mixed file. Unchanged lines in that retained source are context and may include other writers' work; exact source identity does not make those lines workflow-owned. A deleted side is absent. Rename records retain both identities only when the receipt proves a rename; two unrelated path events are not inferred to be one.

After a branch rewrite, Changes prefers the task's current registered patches. When the branch has none, use the existing earlier-version notice and show the readable registered patches as **Historical registered changes**. File and version selection reads those exact objects. Details names any unavailable receipts. The historical workspace is for reading, so it offers neither current line feedback nor current checkout actions. Judge and approval admission still require their own current evidence.

Viewed has one file-level reader control covering every part. Its aggregate stamp binds all that file's own part identities and exact source/patch stamps, so a new own part invalidates its mark. The list and the bulk controls operate on the same aggregate identity. A foreign edit alone does not rewrite the recorded patch or mark. Working operations bind to the workflow, run and session.

At each existing view load/refresh, compare the working file's current content identity with the last retained after-version from this workflow's verified operation chain. This is a bounded source read, not a new watcher or poller. A different/missing file is **Changed on disk since this edit**; failed/limited reads are **Current state unavailable**. The saved part may remain readable as historical evidence, clearly labeled in tree/header and next to the file, but is never called current. Its count is a recorded-patch count, not proof of the current candidate. The changed fixture demonstrates a new test edited after capture. Build/source freshness and gate authority remain separate and are not relaxed by historical reading.

Local working parts and local evidence are not team material. Normal file and patch rows remain quiet; optional Details holds this provenance. At the consequential Ask for review action, its preview names uncommitted files that are not included in the push. The existing branch push, shared walkthrough, team notices and repository-checkout behavior are unchanged; new local source objects are not uploaded. A shared-branch push still discloses other commits separately. No new sharing or approval authority is introduced.

## Evidence and proposed local record

Reuse the existing run/task/native-session binding and tool event stream. Read the raw bounded native record, not the truncated Conversation display. Reuse the existing local content object mechanism and filesystem safety checks; no repository index/ref writes, separate Git engine, OS interception, FUSE, global write lock or required worktree.

Capture is eligible only for an explicitly bound active Feature/Bugfix workflow run, native session and generation, including helpers explicitly bound by the existing parent/run record. A cwd, repository, current-task pointer or peer assertion does not opt ordinary coding into capture. Chat, standalone artifacts, ordinary agent work, unbound helpers and shipped/unbound sessions are no-ops. Do not retrospectively capture history from before that binding. Working on QualityLayer source is not itself a QualityLayer workflow.

Local storage uses one versioned, capped ledger and content-addressed source objects. Its operation record matches the implementation:

```ts
type WorkingRecord = {
  id: string
  task: string // repository/task identity hash
  repository?: string
  session: string // hashed native session identity
  agent: string
  run: string
  generation: number
  head?: string // immutable Git basis before the native operation starts
  input: string // hash of native tool name/input, never the raw command
  at: number
  end?: number
  closed?: number
  state: 'pending' | 'verified' | 'ambiguous' | 'failed' | 'unavailable'
  verified?: true // retained when source is cleared or expires
  operations: { path: string; from?: string; before: string | null; after: string | null }[]
}
```

Before/after values identify content-addressed local objects; null records a non-existing side. The part stamp binds repository/task, native record and tool identity, exact operation and both source identities. Comment anchors additionally bind side and line. Unknown tools or completion shapes never become verified by optimistic parsing. A workflow handed between supported agents keeps its stable task identity; the new run/session independently binds to it. Managed runs require the current active generation; unmanaged native sessions use the fresh explicit workflow-binding epoch. Agent names, peer claims and transcript text grant no authority. Native turn/session end closes missing completions without certifying their edits.

Source reads first validate project/task authority and that the requested part belongs to that bound task's record, then resolve its retained objects. A caller-supplied opaque hash alone cannot read another workflow's object. The same membership rule applies to Full file, comments and previews. A filter changes navigation only: selecting a file still shows all its own recorded parts, and Viewed covers that complete aggregate, never merely the visible/filter-matching subset.

A successful native receipt must identify the exact operation; expected old/new inputs or patch must replay against an exact available preimage and match the receipt and resulting source hashes. Inputs alone are intentions, not successful writes. Two whole-file reads around a call are insufficient when another writer overlaps. A detected conflicting/interleaved call, mismatched preimage/postimage or unpaired result stays ambiguous. Do not claim all bytes between hooks belong to that tool. Identical writes or uninstrumented external writers can remain indistinguishable: this is bounded evidence of a native operation, not universal operating-system attribution.

When committed, match a working part to the registered task commit's exact patch/source relationship; deduplicate only proven matches. A mismatch remains separate and explicitly uncertain. Never assume a later whole-file commit belongs wholly to this workflow. A planned-B-only file is not A-owned. An untracked A file can be included when its native create/Write is verified. Arbitrary shell writes without an exact native file receipt remain candidates, even when their path is recognizable.

## Coverage grounded in current integrations

| Agent | Existing evidence in QL | Proposed working-operation coverage | Arbitrary Shell |
| --- | --- | --- | --- |
| Claude Code | Pre/PostToolUse with call ID; transcript tool input/result; Edit/MultiEdit/Write parsing | Edit/Write only when success, exact operation and retained source verify; NotebookEdit initially unavailable | Candidate only unless a separately verified exact file receipt exists |
| Codex | Pre/PostToolUse apply_patch calls/results; existing Conversation FileChange records remain context | Paired apply_patch with validated source and known completion; a FileChange without the paired preimage stays unavailable | Candidate only; shell text parsing is not a patch receipt |
| Pi | Extension tool_execution_start/end, call ID/input/result; edit/write and native result patch | Same replay/source requirements for verified edit/write | Candidate only |
| OpenCode | Extension execute.before/after, ID/input/output; existing edit/patch metadata readers | Same requirements for edit/write/apply_patch/patch; version-specific receipt validated first | Candidate only |
| Cursor | Turn-end hooks; transcript has input but no results or stable native call IDs | Unavailable with current integration; intentions may supply candidates only | Unavailable/candidate |
| Grok | Turn-end hooks and transcript tool/results; no paired file capture path installed | Unavailable until exact native receipt/source contract is verified; do not infer from names edit/move/delete | Unavailable/candidate |
| Antigravity | Turn-end hooks; transcript results correlated by order, no native call IDs | Unavailable with current evidence; positional result matching is insufficient | Unavailable/candidate |

These adapters have bounded receipt/source fixtures; that is not a claim that every installed client version was exercised live. Release evidence records actual native-client qualification separately. No integration, OAuth scope or agent instruction is added.

## Local storage, privacy and resource budget

Capture is passive and event-driven through existing tool hooks/read cursors. No poller, whole-repository scan per tool, extra agent command, extra commit or policy guard. Capturing an exact preimage synchronously delays that native edit: the existing hook-process overhead plus a proposed maximum 100 ms capture budget per invocation. That is a proposed bound to measure per client, not a zero-cost or measured promise. An elapsed budget skips capture and records incomplete evidence; it never refuses the edit or extends native hook timeouts. Brief metadata serialization never locks user source writes.

Central home caps bound capture to 64 declared paths per native tool event, 1 MiB per text file, 4 MiB source preparation per event, 2,000 events per task and 64 MiB per task. The 256 MiB overall store bound accounts for deduplicated objects and metadata under one short process-shared transaction. The ledger is capped at 8 MiB/8,192 events overall. List refreshes separately cap saved/current source reads; unchecked current versions remain unavailable. Native history is compared as metadata before generating uncovered patches. A view admits at most 128 uncovered diff processes and 32,768 comparison steps; an exceeded budget is unavailable rather than a successful empty read. Existing turn stores are not enlarged or rescanned per tool.

Keep working evidence while the task is open, within those caps; a weekend waiting for Review does not trigger inactivity expiry. Proven matching commits can replace working parts while retained history keeps exact source identity for earlier feedback. Closed/archived source expires seven days after closure, stated in optional storage details. Expired unreferenced objects are removed before admitting more data. Active references are not evicted to admit another edit; over-limit capture stays unavailable. Expiry, missing objects and clear preserve bounded unavailable metadata until task deletion, rather than inventing an empty successful read.

Only regular files within the bound repository are eligible. Ignored files, `.git`, QL internal records, known credential/auth/key paths, environment secret files and binary/oversize files do not have source content captured by default. A path exclusion wins over whether Git already tracks it. No raw shell command, stdout, token, tool secret or full transcript is duplicated into this record. A local opaque native pointer/hash is enough for provenance. Secret-path exclusion cannot identify every secret embedded in ordinary code; disclose local source retention and provide deletion before enabling it.

Paths, evidence metadata, native pointers/hashes and eligible before/after versions used for verification are private user-only files outside the repository/shared index, on the computer running QualityLayer. The browser UI connects to that host; this is not macOS-specific. Candidate/ambiguous metadata is retained too; eligible preimages used to evaluate it count toward the same caps. Excluded secrets/ignored paths have no source content retained by this feature. No automatic team sync, workflow sharing, public artifact export, telemetry or cloud upload of these records/objects. Existing team review material stays unchanged.

App source reads require existing local project/task authority. Task deletion and explicit confirmed clear remove unreferenced content; clearing keeps code and comments and retains bounded unavailable path/part metadata. Closing/archiving starts the retention clock; reopening an active task removes that deadline without resurrecting expired objects. Task deletion removes its metadata too. Pruning accounts for shared objects, rejects linked sources and preserves foreign task records. Missing/deleted objects have unavailable source, never fallback. Exporting local source later is separate scope and permission.

## Model ownership and review

App Model: files-tab, changes-entry, review-files, review-files-contract. Workflow: commit-scope-contract and what a review records; no new workflow step or commit/gate authority. Team/backend data model remains unchanged because records stay local and are not exported.

Prototype queries: default contains committed + tracked working edits; scope=changed shows a local test changed on disk after capture; scope=pending has no verified parts and visible candidates; scope=overlap exposes evidenced concurrent writers; scope=unsupported says coverage is unavailable without claiming overlap; scope=stale exposes missing source; scope=error cannot read scope/count/candidates and never falls back. Narrow scope details collapse to one reachable summary. Illustrative actions send no message, approval, commit or file write.

Review and approval: native Opus reviewed the original design; its findings were addressed, then Max requested and approved the simplified presentation. Before release: exact replay fixtures for interleaved operations and missing results; supported native clients exercised; all three consumer projections, source/comment stamps, create/delete/rename and Chat regressions checked. Passing a parser or hash test alone is not end-to-end proof.
