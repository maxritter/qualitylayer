# While agents work

The pages are the Workflow model's (`implement.html`; code `src/ui/steps/implement/` and `src/ui/steps/progress/`). The agent reports nothing for them: they read its session, its own list and the code.

## Implement

- **What it is at**, large, with the agent's mark: the current entry of its own to-do list, else its last sentence, else "Claude Code builds the change". Under it stands what it does there ("Editing limits.ts"), its last sentences with their times, and its helpers by what they were given to do.
- **Its own list** stands around that line: what is done above, what comes below. Five or more finished or coming entries fold into one row ("5 steps done"), so the one in work stays in view. An agent that keeps no list shows none.
- **Beside it:** the changed files, the largest change first, each opening Code at that file, and the approved page, small, which opens the Plan.
- Standing still, it says why and what happens next: "Stopped at 14:07 · the work so far is kept", "Paused at its usage limit · goes on by itself at 15:00" (demo moment `impl-limit`), "Goes on once you answered".
- After the build the changed files and the approved page stay.

## Verify, while agents check

The same look: what runs now ("Running the project's checks", "A fresh reviewer reads the change"), then the checks and reviewers, first what runs, then what waits, then what is done. Beside them stand **What it must do** with the results that hold so far, and the approved page.

## What waits for the person

A request stands above the page as Owner requests (`stop-states.html`). Review need in the header opens the stage, opens the request and moves the focus to it. While the Plan is written, Decided with you is there already, with Change (`?state=writing`).

The receipt of the project checks names the commits as Checked, Checked out now and In the result. Where they differ, it says first that the checks ran on another version of the code (`?state=checks`).
