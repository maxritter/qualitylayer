# The rows above a task

## Two rows · approved 27 December 2026

Max approved the bars in `docs/artifacts/top-bars`. Where a dated section below describes a header, a step strip, an agent chip, a banner or a fold level, this section holds. Code: `TaskTopBar.tsx`, `StepTrack.tsx`, `StageTab.tsx`, `BarFacts.tsx`, `BehindPage.tsx`, `StepFiles.tsx`, `TaskAsk.tsx`, `TaskMoreMenu.tsx`, `PanelToggle.tsx`, `task-bar.css`; a page fills them through `bar-slots.tsx`. `steps-in-header.html` and `task-header-actions.html` show them.

**First row, the task:**

- Project, name, the Board card and **the factory** the task runs on, by its name (Max, 30 December 2026): its steps come from there, and a click opens that factory. In an artifact or a file of the task, the task's name leads back and the name of what is open follows. Code opened over an artifact or a file reads *← its name / Code*: the arrow leads back to it. Over a step, the step's tab does.
- **What it asks**, one request with one button: *A question for you* with Answer (*A question in Claude Code* while the agent asks it in its own window; Show leads to the page that says so, and stands only on other pages), *Ready to build* with Start build, *Plan waits for you* with Open Plan. With the agent's panel open in front, *Ready to build* and *Claude Code stopped* stand without a button: the panel has it (30 December 2026). On the page that holds the decision nothing is said twice. A permission reads *Asks to run* and the command; **Answer…** shows everything the call will do, with Allow, a button that names the rule the agent would remember (“Allow `bun test:*` for this session”) where it is known, and Deny…. One that is too long to show has Deny… only, and Open terminal where the agent asks there (`conversation-permission-contract.md`). It stands beside the name, away from Approve.
- **The fact:** *7 of 7 proven*, or what the agents do and for how long (*Writing · 2 h*). Beside it the worst of what can change the decision: *1 check failed*, *still red*, *red before this change*. *Code changed since this was checked* stands alone, because the count was given on other code. Comments never sent stand here too, or they would be lost. A click opens what is behind one. One that finds no room is left to the page; no `+1` counts it. While an agent waits for an answer in its own window during the build, it says *Waits for your answer in Codex*. After the approval none of them stand here.
- **The decision:** Request changes and Approve Plan or Approve result; after the approval *Approved* and Create pull request, or where the request stands. At a factory's own stage it is that stage's.
- **The page's tools:** Edit and Share, quiet icons with their names in the tooltip, between the decision and ⋯.
- **⋯**: this page first, then this task. *Changes since your approval* with their number stands there once something was made after it: the dialog shows the commits and the patch, and Approve change approves exactly what it showed.
- **The agent button** while the panel is closed: the agent's mark with its state and *Agent*, or *No agent*. The arrow beside it says what the agent does now. Open, the panel's first tab carries the agent's name, and the arrow stands beside it.

**Second row, where the person is:** (Max, 29 December 2026; `docs/artifacts/task-header`)

- Every step by its name with its ring, three of them or ten, then **Code** with the number of files and **Markdown**. Finished steps fold into *3 done* and later ones into *2 more*; Code and Markdown keep their words. The step in view and every one that runs, waits or failed keeps its name.
- **Markdown** opens the file of the step the person came from, or the last one written, in the page's place. Above it stand the files that are written, by their own names (a factory calls its stages what it likes, the files keep these names); a single one needs no switch, and *For you* or *For agents* stands only for a task of 16.0. Sections that hold nothing are left out. It is the Reader that Files opens; Files keeps every file. In a Chat it opens what the Chat saved.
- At the right end only what moves around in the open page: *0 of 36 viewed*, the previous and next file and **View** with Code open; zoom and theme for an artifact; Conversation and Terminal in a Chat.
- **Live · Verify** leads back to what runs now, from another step or an earlier round. Where the row is short it says *Live* alone, so Code and Markdown stay in view. While no agent works on the task it reads **Current · Verify** with a pin: the task stands there, nothing runs.

**On this page** lives with the page: short lines at its right edge, one a heading, the one in view darker. A click lists them by name. Where the window is wide enough a document's sections stand beside it by name. A page with fewer than three headings shows nothing.

**Behind this page**, under the rows of How it was proven, holds what changes no decision, a row each that opens in place: the checks (*6 checks passed, 1 not run*, with the reason under it), Decided with you, Screens, the second opinion, your comments, the original plan, what was amended. The list of the checks names one that did not run with its reason, and never counts it as passed.

**While a page is edited** its hint stands where the facts were, Undo, Redo, Cancel and Done take the tools' place, and the decision is out of sight until the edit is finished. The open code covers the page, so the facts stand there again while it is open. A permission request stays visible.

**A Chat** has the same two rows: Convert to task, ⋯ and its agent's menu in the first, Chat, Code, Markdown, Conversation and Terminal in the second. With Code open its tools stand there too, and the conversation keeps its place under the code.

**Home, the sidebar and the Board** ask for nothing when something was made after the approval: the task stays under Recently finished as *Approved · not merged yet*. A thread or a failing check on its pull request, and a fix to push to an open one, still bring it back to Needs you.

# Earlier decisions

## Shared headers · approved 1 November 2026

Delete confirmations use **Delete** on a filled red button, as Max requested on13November2026. This applies to task headers, task context menus and artifacts. Cancel and the existing archive alternative remain separate; confirmation and deletion behavior are unchanged.

Max approved the workflow header, then the artifact header with its More button corrected to a compact ghost control. Opus, Fable and Astra supplied independent critiques; the retained header study records the reviewed states. This revision supersedes the October layouts.

The workflow header keeps identity and quiet agent/cost context on the left, then utilities, feedback, pending calls and the current approval. The sidebar toggle occupies the final right-hand slot. Its gutter aligns with the pane it controls. Locked approval is neutral and keeps its accessible explanation; enabled approval is blue. The existing two approvals, confirmations and action handlers remain authoritative.

A task's steps stand in its header (see *Three steps in the header* below). Only the shell's one-row bar (820 px and narrower) keeps the strip under it, in the page column with icons above their labels; completed and future states remain distinct and the selected step stays visible. Plan onboarding highlights the relocated decision controls.

Files already contains branch information, changed files and code review, so workflows have no permanent Changes counter in the header. Chat keeps its existing Changes access. Secondary tools fold before Archive/Delete, based on measured header space; folded commands retain their labels and destinations in More. Common actions return when space grows. Phone targets are at least 44 pixels. The compact agent icon remains available beside an approval so session status and helper history stay reachable.

Artifact page, zoom, theme and device controls sit inline after its name. A viewer with an Agent sidebar has no duplicate permanent agent chip. Common management actions stay direct while they fit, with advanced and folded actions available in More. Unfolding accounts for the measured width of the returning controls; the space freed by folding cannot immediately unfold them into the same overflow, including after restoring a deleted artifact. More uses the same quiet icon treatment as adjacent controls, with one separation before lifecycle actions. All viewer, source-revision and delete safeguards remain.

The active agent's sidebar menu remains available on Conversation, Terminal, Files, Details and Feedback. Existing document reading, task level, model selection and stored preferences are unchanged by this presentation update. Media uses the implemented source and the approved shared screenshot frame.

The step rail, live-row chevron and change-map transitions follow the resolved Animations choice. Full retains transitions even when the computer requests reduced motion; Reduced disables travel and transitions. With no resolved choice, standalone content follows the computer. The model uses its `.ql` root's `data-motion`; the App uses the document root, matching the existing Appearance preference.

## Plan status refinement · approved 6 November 2026

During independent Plan review, the right header shows a compact neutral Reviewing Plan status with the agent work mark. The disabled approval button and its arrow stay out until the Plan is ready; the reviewer identity and explanation remain in a keyboard-accessible tooltip. While findings are being incorporated it says Updating Plan; a failed review says Review paused. The document meta uses the same state and puts its unlock explanation in the status tooltip. Only an actual human choice or available approval gets the human-attention treatment. Ready restores the existing Approve and build here split action. The native terminal band and Details use the CLI waiting_on authority: review work is agent work, and a pending gate alone does not imply approval is available or notify the person.

Max explicitly approved this displayed header design on6November2026. This changes presentation of existing records and preserves the approval boundary.

The sidebar resize interaction is approved 6 November 2026 and implemented in sidebar-resize.html from production components. Panes stop at their minimum before a longer continued drag collapses them while held; the left rail remains draggable in the same gesture. Existing toggles restore their usable widths. Settings navigation and internal splitters retain their resize-only behavior.

Task rows and header activity use the phase or recorded build progress even while a shell tool runs. Raw shell commands, loops, paths and redirections stay in session details; they never replace the compact navigation status. A Chat uses Working while its agent is active.

Planning and implementation both start at High unless their Settings default or an explicit choice for this task says otherwise. Remembered models, location and permission choices may carry forward; a historical effort, including Extra high, does not override the next phase’s default. Continuing a planning conversation as the build applies the configured implementation effort.

Local App and artifact browser links do not expire with time or first use. The server retains at most one random pairing capability for each remember/authority combination in an owner-only file and binds them to its existing server identity. Explicit Forget browsers revokes both sessions and those links. Old or revoked bootstrap URLs return to the App’s normal connection view while preserving their artifact fragment; they never render a raw expiry error. Remote share-link policy is separate.

Session settings keep one Apply action. While a native turn runs, Apply records one replaceable settings intent on that run generation and closes the sheet; it never interrupts work. Conversation, Terminal and hidden sidebars share that server record. The pending choices apply only at the existing accepted turn boundary after active workers are gone. Switching tabs or reloading keeps the intent. A later explicit Stop, generation change or revoked browser authority prevents automatic application. Failures remain visible for correction.

Session settings shows the selected model once. Its stored value is the native model ID; the displayed name never becomes a second synthetic model. Source-backed demonstration sessions use the same IDs and effort values as a real launch.

A native model or effort reading older than later Terminal input or this run generation is not current. Conversation shows its existing unavailable state until the agent reports that field again; a historical Extra high value never fills that gap. Usage totals retain their original recorded attribution.

Max approved newest-first history on6November2026. Every Shipped/Archived list uses its actual closing event; archival time comes from the existing archive marker. A newly archived task leads the combined history even when many older shipped rows exist or the task was created long ago.

For the approved split placement, a question tied to a gate or settling a Plan/Review item follows Approve in. An ordinary question follows Answer questions in. The interactive card, outside preview, notifications, status and badge use that same classification. Compact task summaries retain the existing settles references so hiding the task or reading only its live summary does not change where the person answers.

## Three steps in the header · approved 11 November 2026

Max approved the three-step header on 11 November 2026 (`steps-in-header.html`; code `StepTrack.tsx`, `step-track.css`, `TaskTopBar.tsx`). The track stands right after the task's title: three steps with their names, Plan, Implement and Verify. It never moves. The title takes the room its words need and shortens with an ellipsis, but keeps a readable start (96 px); the free room lies after the track; when room runs out the header folds its actions first (the existing fold levels), and when the title's column is short of room the names of the steps not in view give way to their rings (under 600 px of column), then the step in view's name too (under 340 px); each name stays the step's accessible name and tooltip, and nothing in the column is ever drawn over the agent or the approval. The step in view has its name in full ink on a quiet ground, at the same weight, so the width never changes. A click opens the step; arrow keys move between the three. Where the App draws the shell's one-row bar (820 px and narrower) the three steps stay in the strip under the header, their rings above their names on the rail. The approval, the agent and the sidebar toggle keep their places on the right. A send that fails beside the approval (Get approval, a decision) says so in a small note under the header's actions, never in the header's row, so it cannot squeeze the title or run over the track.

## Step rings · approved 11 November 2026

Max chose D · Progress ring on 11 November 2026 (the `step-marks-draft` study, folded into this model): no round discs and no step icons. Each step is a small ring, as Linear draws an issue's status. In the header every step has its own: a dashed grey ring before it is reached, a ring half filled in the step's colour while it runs, a grey check once done. Home's rows and the sidebar's rows show one ring for the whole task that fills a quarter per step (Plan, Implement, Verify) and is full and checked once Verify is done; the sidebar row names the step beside it. The step colours stay (Plan amber, Implement blue, Verify violet: `--ql-step-plan`, `--ql-step-implement`, `--ql-step-verify` in `palette.css`), but only the step a task is in shows its colour, so a row or the header carries at most one. While an agent works the ring turns; with reduced motion (the system's, or Appearance › Animations › Reduced) it stands still. Who has the move is the row's dot and chip and the header's approval (amber means it needs you). Tooltips and names are unchanged.

## Interaction overhaul · approved 7 December 2026

Max approved the 5-pillar Before/After design (`docs/artifacts/interaction-overhaul-before-after/`) on 7 December 2026:

1. **One place decides (Max, 28 December 2026, replacing the live controls in both places of 7 December):** a task whose person answers or approves in their own agent shows *A question in Claude Code* or **Approve in Claude Code** in the header instead of the App's own buttons. Once that session has ended, the App's buttons take over. **Continue in App** still takes the session over.
2. **Canonical `TaskAttention` action banner:** Home, Sidebar, notifications, and `TaskView` share one server-computed `task.attention` object (`permission`, `startup-prompt`, `questions`, `plan-approval`, `plan-unwritten`, `plan-calls`, `build-start`, `verify-approval`, `verify-need`, `session-stalled`, `pr-attention`). Clicking a *Needs you* row teleports straight to `attention.target` (auto-opening Terminal for permissions/startup prompts), and a compact icon-led `AttentionBanner` (neutral hairline border, amber only on small marks/words) keeps the exact unblock button visible. Since 27 December 2026 this request stands beside the task's name in the first row; there is no banner over the page.
3. **Verify visual annotation:** a recorded screen takes click-to-pin comments. They are sent together, as one message to the task's build session.
4. **3 Gate Modes & Hybrid Jira Sync:** New Task and Settings › General expose compact icon-led **Plan + Verify**, **Verify only**, and **Autonomous** gate modes. Linked Jira tasks show a compact key chip and a **Sync to Jira** card on Verify/Landing that hands the summary to the agent, or posts it through the person's own Jira CLI where one is configured. QualityLayer holds no Jira credentials.

## An approval without a Plan · 21 December 2026

When the Plan's approval opens while `01-plan.md` still holds only its template, the banner, the sidebar row, Home and the notification say **Plan not written yet**, never ready to approve. **Ask for the Plan** (pen) is then the header's one filled button. It sends the Plan back in one click, and the agent hears that it is not written yet. **Approve Plan** stands beside it, plain and working, with its menu: nothing is refused. The banner carries no button of its own here, because the header's is right above it. Open questions still come first. The state is drawn with the Plan's other states in the [Workflow model](../workflow/plan.html#no-step).

## A task that waits for the person · 22 December 2026

The dot and the words say the same thing everywhere. An agent's window that is only still open never covers what waits for the person: **Running in the App** belongs to tasks under Running.

| Waits on | Sidebar row | Home | Board card |
|---|---|---|---|
| Plan approval | amber dot, *waits for you* | Review the Plan | Review the Plan |
| Open question | amber dot, *1 question* | Answer 1 question | Answer a question |
| Final review | amber dot, *waits for you* | Review the change | Review the change |
| A factory's own stage | amber dot, *Reproduce · your decision* | Review Reproduce | Review the stage |
| An agent that ended | stop square, *Stopped · Continue* in red | Continue (agent) | Stopped |
| A build that stopped early, by an error or unfinished | stop square, *Stopped* in red, no spinner | Stopped, *Open the agent* in red | Stopped |
| A build that stopped on the person's own message | empty ring, *Stopped* in the neutral tone | Stopped, *Open the agent* in the neutral tone | Stopped |

The Board puts each of these cards under Needs you. For a stage and a stopped agent it only shows that: the saved card, and what starts next, are unchanged. A Chat the person stopped keeps its empty ring.

The bar over a task's page always ends in something the person sees. **Review changes** on Verify opens the diff over the page and takes the focus there; Esc gives it back to the button. A build that stopped early (after "stop here", an error, or when the automatic continuation gave up) says why in the bar, in one full sentence, and **Send a message** opens the agent's panel and puts the focus where the person writes. The bar is red for an error or an unfinished step, and neutral when the person said stop or the agent answered their question: that stop is what they wanted. The page says when it stopped and that the work so far is kept. A factory's own stage (**Review Reproduce**) brings its decision into view with the focus on it. On the Plan's own page the bar is absent, because the header holds **Approve Plan**; on any other page of the task it reads **Review the Plan** and opens it.

## Archiving a running workflow task · approved 5 December 2026

Max approved Option A (from `archive-running-task`, folded into this model and deleted) for GitHub #277: archiving a workflow task whose managed agent session is still running asks **"Stop and archive?"** (`The agent is still running.` / `Keep working` / `Stop and archive`), matching Chat's confirmation dialog, from the task header, task delete dialog ("Archive it instead"), and sidebar context menu. Confirming stops the task's managed session(s) and releases their checkout/task leases on the server (`PUT /api/tasks/:id/archive`) before marking the task archived and refreshing the running-session list, so Home, Usage ("sessions running"), and New task checkout leases stay consistent. If stopping fails, the error stays visible in the dialog and the task remains unarchived. Tasks with no live managed session keep one-click archiving with no dialog.

## After the approval · 23 December 2026

Max approved one line with one button where Approve stood (the Workflow model's `after-approval.html` holds every state; code `landingHeader` in `shell/lines.ts` and `LandingActions.tsx`). The sentence shortens before the button does. Mark as merged is in More, only while the change has not landed and no pull request is open. The card with its file list is gone. Every stop is decided in this header: the Plan, the finished change, and the gate of a factory's own stage with Request changes and Approve, or Leave it and Create pull request.

## Many stages · 23 December 2026

A factory with four or more stages has its own row under the header (`steps-in-header.html?state=stages`). Names shorten first, each keeping its marks and at least nine characters; the stage in view keeps its whole name. A shortened name is whole in its tooltip, its spoken name and All stages. Only then does the row scroll, with the stage in view brought into it (`?state=stages-last`).
