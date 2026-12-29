# Checks and receipts in a second repository

Name each additional checkout as `` - **Repository:** `/absolute/path` `` under the Plan's Scope › In scope before approval. The primary checkout remains the task's owner. Only the named checkout, or a worktree of it, can take a second-repository check. A build under way can move to the worktree that holds its code; checks and reviews start again there.

The agent uses `qualitylayer check task T<n> --repo <checkout or worktree>` for a card's Verify command. The result records the checkout and its own commit and input fingerprints. The primary project's all-checks, review candidate and release do not use this proof as their own. `verify` also scans the task's files in the second repository and checks their code health; its project checks run in the primary checkout, and the reply says so.

QualityLayer never auto-commits in either repository. Verify and Review inspect `git diff <base>...HEAD`, the working tree, and untracked files in each approved checkout directly. A later edit there ends a passed review as one in the primary checkout does; a commit alone does not. The primary checkout's branch and release destination stay with the primary repository.

When the person adds to an approved Plan during Implement, record their addition in `01-plan.md` as an `> [!ADDED] build · <why>` block. Then run `qualitylayer plan amend --by user --note "<what changed>" --asked "<their exact words>"`. The words are found in the chat, an answer or a comment since the approval, or in a note that went out with it; without them the command is refused (`src/core/gate/amend-asked.ts`).

## Approved Plan waiting for an outside build

Until the build starts, the stage's page is headed Ready to build. The approval time, planned size when present and Read the Plan share the line below it. It leads with the chosen action: compact in the planning agent and say “build here”, or the same conversation builds next. The shared **Other ways to build** disclosure reveals the alternate route and the copyable prompt for another session. It opens and closes with the usual keyboard controls. Opening the Plan or copying the prompt leaves the recorded build choice in place. The task header supplies the title.
