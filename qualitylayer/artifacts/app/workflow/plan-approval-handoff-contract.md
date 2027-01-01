# From the approved Plan to the build

## The approval opens the build

Approving the Plan records the decision (`gate.json`), the approved version and what lay in the checkout before the build. Nobody declares a build: the session that goes on from the approval leads it (`build-lead.json`), or one that runs `progress`, `done` or `task takeover`. Another session that names the task is told where the build runs. The reply of `task takeover` asks the new session to open the sources the Plan rests on before it changes the approach.

An approval never stops or interrupts a planner at work. What happens next is the Workflow setting `planHandover`, or the person's pick in the menu beside Approve, saved as `handover` with the decision. A Plan that Verify only or Autonomous approves by itself takes the same way.

- **`continue` (default):** the planning session builds. An idle one gets a message at once; one in the middle of its turn picks the approval up when the turn ends.
- **`fresh`:** the planner finishes its turn and ends, and a new session builds in its checkout, with the task's pinned agent, model and effort, or the worker the factory names for the stage. The queued handover survives a restart, waits while a permission is open, and is dropped once a session has taken the build. Outside the App the reply offers the build prompt.
- **The person's own pick:** where to build, or a schedule.

A terminal opened beside the task shares its checkout. Only a run bound to the task receives its approval or counts as its builder. Native permission decisions stay independent. A message that did not reach the agent is said, and kept until the agent takes it.

## Who ends a turn during the build

- Only the person. A message that only asks something frees that turn until the agent's next workflow command. A stop, “wait until …” or an interrupt holds until the person sends the agent on, by a message or in the App. What arrives meanwhile stays queued.
- A turn that ends by itself in the middle of Implement or Verify is sent on (`src/core/run/stop-guard.ts`). Every such message tells the agent to end its turn if the person asked it to stop. The limits: twice for the same state, and six times since the person's last message or since the task's own record last moved.
- A turn that ends while the agent's own helper or workflow still runs is a wait. For an open command the agent is asked once whether it waits for it, and in later turns again only after it edited something itself: a server left running looks the same as a test run. Neither shows the build as stopped.
- `next` names the first task of the checklist that is not ticked, and how many there are. Nothing depends on it.
- A question in the agent's chat, an open need, a running second opinion and the open review are the person's or somebody else's turn: nothing is sent.
- A planner may stop before the build where its approval goes to a fresh session or the person picks the place.

## Before the approval

- **One place asks:** the App or the agent's chat, as the person set it (`answer-authority-contract.md`). A session outside the App waits with `qualitylayer gate wait`, however long it takes.
- **The cadence is set at the start** (`gate_mode`; `task start --gates` picks another, `task set gates=…` until the Plan's approval). Under `verify-only` and `autonomous`, `gate open plan` approves the Plan itself (`by: "auto-mode"`) once nothing waits for the person.
- **Both approvals off, for one task:** `--gates none` or `task set gates=none` (also during the build), from an agent only with the person's words. `done` then ends the task itself (`src/core/done/open-review.ts`) once nothing is open: no red check, nothing left with a reason, no point that is the person's to confirm. Else the review opens as always. No setting does this; commits, pushes and pull requests still take their words, which count from the message that switched the approvals off.
- **A factory that asks less often** than the one tasks start with here (`fewerApprovals` in `src/core/run/asked-to-loosen.ts`) is an agent's to start or make the default only with the person's words. A review or an automation changes no code and is free.
- **An open question holds the approval,** however it was asked. The reply says how many wait. Home names the questions, not the approval.
- **A second opinion** says which Plan it read. When the Plan changed since, opening the approval says that nothing is due for answers to its findings, and names `qualitylayer review plan` for a changed scope or approach; Reviews in the Plan says that it read an earlier version. The planner answers each finding, Taken or Kept with a reason. A finding only the person can settle becomes a question, marked `late: true` and `settles: ["plan:finding:<n>"]`. While it still reads, the person can read too; approving then asks whether to wait.
- **A page the person knows is the Plan.** `task start --from-plan <artifact> --asked "<their words>"` takes an artifact as the Plan's page, byte for byte. When the agent's own record of the chat holds the output of an `artifact open` of it, and the files did not change since, their “build it” approves that version and the build starts. Done means is then the agent's own list, marked as such: “You approved the page, not this list.” Otherwise the page waits for the approval as always, and the reply says why. What the agent writes about it, or prints itself, proves nothing.
- **After an approval at Plan** the person can still ask for a change. The approval stays in history for the version they read; the next one is for the new version.
- An App answer is saved before the planner reads it, and `question poll` returns it once. An answer typed in the chat is recorded with `question answered --id <id> "<answer>"`. A picker is shown once.
- The picker for the approval is named **Plan**, the last one **Review**. Approve decides; Give feedback and Show the Plan leave it open. A question travels in full to the App, the picker and the numbered list.

## Changing the approved Plan

- What the person approved is Done means, Out, the repositories, their answers and the page. It changes only with their words: `plan amend --by user --note "<what changed>" --asked "<their words>"`, found in the chat, an answer or a comment since the approval, a note that went out with it, or another sentence of the message that approved the Plan, which the App then shows beside the change (`src/core/gate/amend-asked.ts`).
- What the agent decided itself, the project checks included, it changes with `plan amend --by agent --note "<what and why>"`. No approval opens again, and the person sees each change with its reason under Changed after your approval.
- A wish of the person's during Implement or Verify counts at once: `plan amend --by user --asked "<their words>"` adds it to Done means in `01-plan.md`, in an `> [!ADDED] build · <why>` block with their words, and the approval stands.
