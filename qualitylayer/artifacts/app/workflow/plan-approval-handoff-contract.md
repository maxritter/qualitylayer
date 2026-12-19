# Plan gate handoff matches the current move

## In-place Plan → Implement handover & turn-end safety · approved 9 December 2026 (v15.0.1)

Plan approval never kills or interrupts a live planning turn. Inside and outside the App, approving a Plan records the gate decision durably (`gate.json`) and honors the Workflow setting `planHandover` (`"continue"` default, or `"fresh"`), with one-off overrides in the Approve split menu (`Start a fresh build session` / `Continue in this session`, `Choose where to build`, `Schedule build`). The Approve ▾ pick is saved as `handover` in the same `gate.json` write, where sessions outside the App read it; without one, Settings decide. A Plan that Verify only or Autonomous approves on its own takes the same handover. `Start a fresh build session` stays available without an App planner.

A terminal opened beside the task shares its checkout. Only a run bound to the task can receive its approval or count as its builder. Opening or closing a shell leaves the selected handover unchanged.

The wake points to the task’s own `qualitylayer next` result to confirm the recorded decision before starting. Native permission decisions remain independent. A failed terminal connection leaves the approval pending. At turn end the server checks the same task, native session and accepted Stop again before sending. It keeps the handover and records a delivery failure until the terminal accepts the message or a hook picks it up. A permission prompt, pause or new turn prevents input.

- **`planHandover: "continue"` (default):** promotes the live App planning run in-place (`purpose: { kind: "task", task }`, preserving `plannedInApp: true`) without tearing down its PTY or restarting via `--resume`. If the planner is idle, the server injects the wake prompt immediately; if it is mid-turn, the server records durable `pendingHandover` + `pending-wake.json` so the planner finishes its turn cleanly and picks up `qualitylayer build start` via its Stop hook (or server turn-end wake fallback). Task launches pass the configured `subagentModel` from the start so vertical-slice subagents automatically run on the lighter worker tier without restarting the lead.
- **`planHandover: "fresh"`:** waits for any active planner turn to finish cleanly (persisted server-side via `pendingHandover`), retires the planner gracefully at its turn boundary, and launches a fresh build session in the planner's checkout (its worktree or branch when it had one). Build defaults give the model, effort and worker model; the agent is the planner's, else Build defaults' agent, else the last build's. The queued handover survives the planner stopping and a server restart, waits while a permission or startup prompt is open, and is dropped once a build has started (`build-start.json`). Outside the App, the approval reply offers the fresh session's build prompt first, then `qualitylayer build start` to continue in place.
- **Stop guard:** before `build start`, the planner may end its turn only when the approval's handover is fresh or the person's own pick (`Choose where to build`), or the App queued its fresh handover. Under `continue` it is sent on to `qualitylayer build start`.
- **`bind-next.ts`:** allows a planning run whose Plan is approved (and not handed off to a fresh/outside build) to promote in-place when running `qualitylayer build start`, eliminating the `"This run is for planning"` refusal inside the App and under `verify-only`/`autonomous` cadences.

## Dual-surface Plan handoff & zero-wait turn end · approved 7 December 2026

Plan approval stays live in both the App header and the agent's chat. A session outside the App waits with `qualitylayer gate wait`, which returns when the person decides. The approval cadence is fixed per task when it starts (`gate_mode`; `task start --gates` picks another). When it is `verify-only` or `autonomous` and nothing the person must settle stays open, `qualitylayer gate open plan` approves the Plan itself (`by: "auto-mode"`) and its reply names the handover above.

The Plan handoff invites reading or feedback. Its generic wording does not assert that Approve is currently available: existing review work, unanswered questions or a saved late answer can still keep it locked. The main reply and its next move explain that work. Pending-review wording retains its specific explanation.

This is a words-only correction. Presentation adds no lock read, readiness flag, gate guard, answer receipt, acknowledgement command, timer or workflow step. The existing gate remains authoritative: it refuses approval while work is pending and accepts the person's decision after the normal answer pickup and reply. App controls and their permissions stay unchanged.

Qualification distinguishes unresolved Ask, unanimous Kept without the person's choice, the person's Keep before the planner folds it in, and the ready state after that normal fold. A scripted review input is not evidence of a real model review.

Put `late: true` and `settles: ["plan:finding:<n>"]` on each late question in a batch. When an open question names a review finding, the gate reply and `next` name that finding and question so the session ends its turn cleanly until the answer arrives via hook or `qualitylayer inbox`.

An App answer is saved before the planner reads it. The tool hook names the batch and the poll command. Poll returns the answer and its receipt, which the planner uses to record the reply. An approval wait in the background also returns when the planner has work to do, including reviewing findings, folding a late answer or responding to comments.

During Plan approval, the reviewer’s pending feedback arrives with the gate decision. If reopening the Plan is blocked by a previously delivered comment, the agent can find it with `qualitylayer comments list` and answer that ID with `qualitylayer comments resolve`. Listing a comment does not change its delivery or approve the Plan.

While the task is still at Plan, the person can ask for a revision after recording an approval. The recorded approval stays in history and applies to the revision the person read. If the Plan has moved, `next` and `status` offer the draft and gate commands. The next approval applies to the new revision. The build still checks the revision at its existing approval boundary.

A second opinion records the Plan it read. The planner folds its findings into the current Plan. Run another second opinion when the edits warrant one. The gate reply to the person explains that the reviewer read an earlier revision.

When the Plan needs prerequisites, the scaffold supplies the `## Prerequisites` heading and table together. The numbered finding title is part of the review shown in the Plan. A separate `Answer:` entry records what the planner did.

The native picker hook points the planner to `qualitylayer question poll` when it is still waiting for saved evidence. Poll collects saved picker results. Repeating the same ask can read a saved single answer. Show the picker only once. If the person's answer appears as a message in the chat, the agent can record those exact words with `qualitylayer question answered --id <question-id> "<answer>"`. Saved answers and approvals settle atomically in `gate.json` and wake or resume the session via event-driven hooks or `qualitylayer inbox` without polling loops. The question help lists the choice fields and the fact limits for batches.

The native approval picker identifies its tab as **Plan** and asks **Approve the Plan?**. Approve Plan says “Clears this revision for building.” Give feedback says “Say what should change first.” Show the Plan says “Print the Plan’s opening here.” The last two choices keep the gate open. The agent asks for changes or reads the Plan lead in chat, respectively. The host retains the native picker controls and its own escape choices. The gate ID still binds the saved choice.

The question’s wording travels in full to the App, native picker and numbered fallback. A saved answer retains that same wording, including costs or timing at the end. A payload refused for a size limit leaves no partial question.

When a fresh native session takes the approved build, its recorded lead owns the activity shown through Verify, even if the CLI cannot identify a parent process. A task visitor or a terminal with no matching lead does not take ownership.
