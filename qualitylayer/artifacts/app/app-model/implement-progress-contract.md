# Progress of the build

The build has a page of its own (the Workflow model's `implement.html`; code `src/ui/steps/implement/`; approved by Max on 27 December 2026): its steps as a list or a graph, each with its tasks. Every other working stage shows the closed list (`src/ui/steps/progress/`), and so does a build without steps.

A step works while an agent reported on it; several can work at once, and each stands open. Every task an agent reported on is marked as running, also several of one step. The heading counts the steps (“2 of 4 done”). The sidebar row counts the Plan's steps and tasks; while it does, the agent's own list is left out, so there are never two counts; elsewhere the hover calls it “the agent's own list”. When nobody works, the step the build stopped in stands open, else the first one that is not done. What the person opened or closed stays so. Checked cards alone do not prove that an agent is running, so a step with some checked cards and nobody on it does not read as working. A step whose cards are all checked is done and offers its files in Code. A stopped session leaves no row working and erases no completed work: the task it stopped in reads Stopped, or Paused when the build goes on by itself after a usage limit (demo moment `impl-limit`). A half-written set of steps never replaces the last whole one.

## What waits for the person · 23 December 2026

A request to the person stands above the steps in Implement too, as Owner requests (`stop-states.html`). Review need in the banner opens the stage, opens the request and moves the focus to it. While anything waits, the line under the title does not say "you are not needed"; the banner and the line ask the same resolver. While the Plan is written, Decided with you is there already, with Change (`?state=writing`).

The receipt of the project checks names the commits as Checked, Checked out now and In the result. Where they differ, it says first that the checks ran on another version of the code (`?state=checks`).
