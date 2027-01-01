# While agents work

The pages are the Workflow model's (`implement.html`; code `src/ui/steps/implement/` and `src/ui/steps/progress/`). The agent reports nothing to QualityLayer for them: they read the slices it keeps in `02-implement.md`, its session and the code.

## Implement

- **The slices**, as the agent cut the plan: number or check, title, a mark per task ("3 of 12" from eleven on), and the tasks below, every slice open. With more than 20 tasks the finished slices start folded. The page follows the file as the agent ticks, adds, splits or reorders. An open task is never marked as missing (demo moments `now`, `impl-first`, `impl-light`; 8 slices of 5 with `?scale=large`).
- **What it is at** stands at the first open task, with the agent's mark: what it does there ("Editing limits.ts"), its last sentences with their times, and its helpers by what they were given to do. Once every task is ticked it stands below the slices.
- **The count** in the sidebar and on the page is the slices'. An agent's own list stands in only without slices.
- **Without slices** (a small fix, an agent that writes none) what it is at stands alone, large: the current entry of its own to-do list, else its last sentence, else "Claude Code builds the change". Its own list stands around that line, done above, to come below; five or more entries on a side fold into one row ("5 steps done"). An agent that keeps no list shows none.
- **Beside it:** the changed files, the largest change first, each opening Code at that file, and the approved page, small, which opens the Plan.
- Standing still, it says why and what happens next: "Stopped at 14:07 · the work so far is kept", "Paused at its usage limit · goes on by itself at 15:00" (demo moment `impl-limit`), "Goes on once you answered". A pause that ends by itself is no Needs you: Home and the sidebar show it under Running, without colour.
- After the build the slices, the changed files and the approved page stay. A build of 16.0 shows its slices the same way, and below them what it decided.

## Verify, while agents check

The same look: what runs now ("Running the project's checks", "A fresh reviewer checks the change"), then the checks and reviewers, first what runs, then what waits, then what is done. After a fix the checks that run again say so (*again on the new code*). Below them stands the approved page.

## What waits for the person

A request stands above the page as Needed from you (`stop-states.html`). Open in the header opens the stage, opens the request and moves the focus to it. While the Plan is written, Decided with you is there already, with Change (`?state=writing`).

The receipt of the project checks names the commits as Checked, Checked out now and In the result. Where they differ, it says first that the checks ran on another version of the code (`?state=checks`).
