# A task with a second repository

The Plan names each further checkout in a line of its own, anywhere but under Out: `` - **Repository:** `/absolute/path` ``. It is part of what the person approves. The primary checkout stays the task's owner.

- `qualitylayer done` scans the task's files in the second repository and checks their code health, and the reviewer reads them. The project's checks run in the primary checkout.
- A check that has to run in the second repository proves a point: `qualitylayer evidence add --point <n> -- <command>`.
- A later edit there ends a passed review as one in the primary checkout does. A commit alone does not.
- QualityLayer commits in neither repository. The branch and the place a pull request goes to stay with the primary one.

## The build moves to the code

A build can move to the worktree that holds its code: `qualitylayer done` or `qualitylayer progress` there, or `qualitylayer task takeover <task>` for a new session. Checks and reviews then belong to that code.

## Approved, and built in the person's own agent

Until a session takes the build, the page is headed **Ready to build**, with the time of the approval and Read the Plan. It leads with the way that was chosen: compact in the planning agent and say “build here”, or the same conversation builds next. **Other ways to build** opens the other way and the prompt for another session. Opening the Plan or copying the prompt changes nothing.
