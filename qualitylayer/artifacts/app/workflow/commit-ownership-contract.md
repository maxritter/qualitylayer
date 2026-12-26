# Working-tree ownership

Implement, Verify, standalone reviews and follow-up fixes leave changes in the working tree. A request to fix a problem gives no permission to commit. The person decides when to commit. Agent instructions preserve staged work regardless of size, origin or overlap with a task. They never prescribe a commit to record a baseline, prove a fix, answer review feedback or resolve a refusal.

Verify checks the existing branch difference and the task's staged, unstaged and untracked files. An uncommitted file is left out only when it is surely not the task's: last written before the task began and as the build found it, or exactly as another task's session left it. A file a card names or a session of the task edited always counts, and so does one no record explains; the reply says how many it left out (`diff.others`) and how many it could not place (`diff.unclear`).

## Rewritten build history

After a rebase, the builder can inspect receipt and lease changes with `qualitylayer doctor --json` before finishing Implement. Doctor reports on all open tasks in the repository. If its proposed repairs are all intended, `qualitylayer doctor --repair` can remove a stale duplicate whose changed paths, resulting blobs and modes match a registered successor. Once all remaining receipts are on HEAD, the builder can canonicalize the current task’s receipts and retry Verify. A shared patch ID alone does not prove the same resulting files.

A recorded branch can also move to a replacement history prepared in another checkout. When its reflog proves that move and adjacent old and replacement receipts fork directly from the same parent, Verify can judge the current tree afresh. The original receipts stay intact and no slice ownership or earlier verdict carries over.

The Verify refusal points to this recovery when a rebase leaves stale receipts. The Implement brief fills in the task document name for the existing whole-record validator after the builder writes `## Proof order` at the same level as `## Task cards`.

Native file edits provide ownership receipts. The shell hook can recognize literal destinations; allowing a shell command does not establish authorship.
