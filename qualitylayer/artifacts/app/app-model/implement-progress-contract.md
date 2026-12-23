# Progress of the build

The build shows the closed list of every working stage (the Workflow model's `implement.html`; code `src/ui/steps/progress/`), one row for each step of the Plan.

A step works while an agent reported on it; several can work at once. Checked cards alone do not prove that an agent is running, so a step with some checked cards and nobody on it reads as waiting, and opening it shows the ticks. A step whose cards are all checked is done and offers its files in Code. A stopped session leaves no row working and erases no completed work. A half-written set of steps never replaces the last whole one.

## What waits for the person · 23 December 2026

A request to the person stands above the steps in Implement too, as Owner requests (`stop-states.html`). Review need in the banner opens the stage, opens the request and moves the focus to it. While anything waits, the line under the title does not say "you are not needed"; the banner and the line ask the same resolver. While the Plan is written, Decided with you is there already, with Change (`?state=writing`).

The receipt of the project checks names the commits as Checked, Checked out now and In the result. Where they differ, it says first that the checks ran on another version of the code (`?state=checks`).
