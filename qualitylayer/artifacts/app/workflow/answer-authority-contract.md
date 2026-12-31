# Retained answer authority

During Implement and Verify the agent settles what the reviewers find and commits only when asked. Decisions only the person can make go through `qualitylayer question ask` so their answer setting applies even in Terminal view. Native permissions stay with the agent.

## Picking up a standalone Implement answer

When an Implement question is asked in the terminal, the person answers in the agent's chat. The App takes the answer only once that session has ended. For an App answer, use `qualitylayer question poll --task <task> --json` and match the question ID in `answered_meanwhile`. Poll picks up all unread answers for that task once. Use the saved answer without asking for it again.

The terminal ask and re-ask replies name this move. A closed `question answered` refusal points to the same command when the answer came through the App. Record new human words given in the agent's chat with `question answered --id <question-id>`. A saved App answer keeps the authority of the person's original choice.

## Bounded native session proof

Antigravity can write its picker display and completion times twice before the answer in a saved session. An identical second pair describes the same interaction. A picker asked beside other tools in one step is proven only by the row at its own place: Antigravity numbers a step's results in the order of its calls, whichever finishes first. Conflicting times, two pickers in one step, a step begun while a result is outstanding, skipped choices and automatic answers cannot establish a person's choice. After Antigravity records a server restart, which stops its running tasks, a new isolated picker can establish its own answer. The restart does not complete an interrupted picker.

Plain and compressed Codex histories use the same proof window: at most 1 MiB of identity/header bytes and 7 MiB of recent bytes once the history exceeds 8 MiB. Incomplete boundary rows are discarded; omitted middle records cannot establish a missing picker call or approval. Session, checkout, call, answer and completion checks retain their existing authority. Compressed histories are read as a stream while retaining only those windows, without materializing the whole decompressed history.

A Plan batch keeps each question's identity across overlapping batches. A correction cannot
pick between two answers by number alone. Once the Plan is approved its batch answers stand.

## Idle planning answer delivery

The last answer to a genuine App batch may continue only its original running, idle native planner at the existing accepted lead Stop. The Stop keeps its actual sequence and time through trailing SubagentStop and known idle_prompt notifications. Those informational records neither become a new Stop nor move its boundary. Unknown notifications, permissions, new work or prompts, real terminal input, interruption, explicit Stop/Pause, changed native session or generation and active workers still prevent delivery. A terminal focus report is protocol traffic, not the person's input or a reason to cancel a guarded handoff.

The combined question strip can show several batches. Both answers and Tell me more wake the agent with the poll command for the batch that asked the question.

Saving, sending and consuming answers remain separate facts. The existing batch continuation records one attempt for that answer revision; native pickup alone marks consumption. No timer, retry, synthetic native event, approval or model instruction supplies missing evidence. Question continuation does not approve the Plan or the finished change.

This nonvisual contract covers the local-first answer-store migration. It does not activate the migration or apply a workflow-stage mapping. The two human approvals, revision checks, amendments, evidence, native questions and permissions keep their existing owners. Existing stage values remain original record data.

Item answers belong to the task's private runtime owner. Preserve each original id, order, kind, note, quote, exact item digest, delivery/pickup/reply state, withdrawal and native question receipt. Question history remains in `question.json`, `questions.json` and the question batches. Gates, decided snapshots, attestations and approved revisions remain authoritative in their current stores; conversion never writes a stage or creates an approval.

Legacy records are classified by their accepted shape and independently recorded binding. A known answer kind with an item is retained as answer history, including a materialized genuine answer carrying historical author metadata. Raw team/link mirrors, ordinary annotations and the word “approve” carry no approval authority. An unknown or stale binding stays historical: conversion must not stamp the current item digest onto it. Existing native receipt identity can establish the exact historical question/gate relationship, but cannot approve another revision.

Only an answer bound to the exact current item digest is eligible for new item pickup. A matching independently supplied native receipt includes the question id, number, picked label, receipt identity, item, document and accepted answer kind. When that exact question/gate revision independently preserved the item digest, the binding may retain that digest separately while leaving the original answer's absent `seen` untouched. An unbound receipt cannot supply today's digest. Answered, resolved or recipient-confirmed records are not offered again. Withdrawal/revisit remains a correction, and a change request never becomes agreement or approval. The existing question/gate stores continue to determine their own delivery and decisions.

Item pickup belongs to the existing native session's delivery cursor. The store reserves the existing `item:<id>:<created>` identity for that session and can return the same identified handoff after a committed-write error or process restart. Reservation leaves the answer's delivery/pickup evidence unchanged. A retry is suppressed and delivery recorded only when that recipient's existing cursor/native receipt confirms consumption; a missing native pickup timestamp is not invented. A saved reservation is not proof that stdout or native transport reached the recipient. Callers must preserve that distinction; physical exactly-once response delivery cannot be promised across a process loss. Already delivered history without a pending reservation remains history. No agent acknowledgment command or new workflow loop is introduced.

The converter accepts only an explicitly prepared incomplete migration for one registered owner, after legacy writers are quiescent. Its owner-bound native lock serializes current converters; source/asset rechecks refuse completion if an old writer changed the snapshot. It snapshots both local comment stores and referenced safe attachments, writes the retained answers and private archive, verifies them, then records completion. Failure keeps originals and leaves the conversion incomplete. Retry reuses exact ids and source hashes; concurrent pickup is serialized. No helper, polling loop, agent start, network request or new approval flow is introduced.

The first storage unit has no production callers. Activation requires one coordinated change to retained gate/question/batch/wait/item/page consumers and retirement of the mixed-store annotation writers. Two writable authorities are not an acceptable intermediate product state. Windows current-format record I/O fails closed as unsupported; Windows migration must remain inactive until its no-reparse native boundary is implemented and qualified. This is unfinished platform work, not a completed Windows migration.

## A2 integration contract (source preparation; activation pending)

Retained item writers, native question/batch pickup, point agreements, gate change detection, item/page projections and the existing wait cursor move together to the dedicated answer owner. The actual question, batch, gate, decided, attestation and amendment records retain their owners and identities. The upgrade adapter derives bindings from those real records and displayed revision, not caller JSON, an author label or current words substituted for an old unbound answer.

A formal Request changes action keeps its words on the gate/native decision record with the gate identity and revision. It is a changes decision even when its text says “approve”. Ordinary annotations stay inert in the private archive. Missing historical note provenance is not invented; exact native question/decision receipts may recover genuine context. No annotation pickup/resolve obligation or replacement helper is introduced.

Preparing a CLI response, a pre-emit save and the old wait cursor are not independent consumption proof. The existing native delivery owner supplies actual consumption evidence where supported. Otherwise the same stable identified item handoff remains recoverable with delivery unknown, without an agent acknowledgment command or synthetic transcript message. A fresh question/correction cannot be suppressed by an older item's receipt.

Old comment/thread/helper/CLI admissions and background writers must be quiescent before current-format activation. Original stores and bytes remain intact. A2 source may be prepared and tested with explicit synthetic migration state; it must not automatically upgrade production callers before independent R3 recheck plus quiescence and consumption qualification. Windows activation remains blocked.

Record I/O uses the trusted context filesystem port. The real context binds it lazily to the existing anchored native owner boundary; missing/unsupported capability fails safely. The virtual filesystem adapter exists only in test fixtures and is neither native qualification nor a licensing replacement. No environment setting or request body can select a port.

Runtime-only history references resolve through the port's fixed 64 KiB project-registration reader and sealed home, then validate the exact task runtime and registered live checkout. They do not fabricate a Task root or use arbitrary pathname access. Legacy canonical decided/question/gate history remains readable before current-format activation; unsupported current-format I/O is never caught and replaced by pathname access.

The current answer projection carries its independently bound digest explicitly. A later item revision cannot inherit an old chat agreement merely because the old record was delivered. Superseded drafts remain historical records; a withdrawal after a reserved or delivered handoff remains a new revisit correction. New attachment bytes belong to the dedicated answer record owner and its bounded attachment manifest. Migrated attachments refer to the immutable annotation archive entry. Both transports expose opaque record/answer/asset references with available/missing/unsafe state; legacy absolute paths remain only inside inert original evidence.

Current-format App mutations carry one stable action identity per person's action, reused for its transport retries. It identifies the saved record and never proves approval or native consumption. A retry of an earlier action after a later withdrawal returns its historical result without reactivating authority. Even an unsent withdrawal retains an inert action record so its own later retry cannot withdraw a newer answer. Answer and word-agreement updates share the existing answer transaction; retry reconciles an incomplete word update only while that action remains current. Current-format activation requires the matching App request transport.

## One place asks · Max, 28 December 2026

The person sets one place for questions (`answers`) and one for approvals (`approvals`): the App or their own agent. Only that place asks. This replaces the rule of 7 December, under which both places took the same decision.

- **In the App:** the agent says in one line that something waits there, opens no picker and prints no question. It writes no second plan in a plan view of its own harness, whose Start button would ask again.
- **In my own agent:** the agent's picker asks. For a question the App shows a notice instead of a card (Max, 30 December 2026): who asks, where to answer, the questions as plain text, and no choices, because boxes that take no click were taken for buttons. The Plan and the result stay there to read, with **Approve in Claude Code** where the buttons would stand. The server refuses an answer or approval sent from a page all the same (`src/core/task/asked-there.ts`, `src/server/one-place.ts`).
- **When that agent's session has ended,** nobody is left to ask there, so the App takes the answer or the approval. An interrupted turn is not an ended session.
- Marks and comments on a page stay possible in the App at any time. A task started in the App always asks in the App.

## Any words of the person decide · Max, 29 December 2026

Everything that needs the person can be decided in the agent's chat in natural language, in any language: the Plan, the final review, a factory's own stages, `factory retry`, `ship skip`, `ship create`, `task archive`, `plan amend --by user`, and what changed after the final approval. The agent reads what the words mean and passes them on with `--asked`. No code reads their meaning: there is no list of phrases, conditions or negations.

What the code checks (`src/cli/commands/person-words.ts`, `src/core/run/person-asked.ts`, `saidByThem` in `src/core/task/prompt-words.ts`):

- **Whose words.** The quote, whole or in part, stands in what the person typed in the session that runs the command: a message, or words typed into the agent's own question dialog (below). Case, punctuation, quotation marks and spacing do not count; a dictated or long message that arrived as a paste does. Refused are a helper, a Codex subagent, a message QualityLayer typed itself, a `>` quote, a paste marked as from elsewhere and a message from another agent's session.
- **When.** After the stop opened. A reopened stop needs new words, with one exception at the Plan (Max, 30 December 2026): "Make it smaller, then start building" asks for a change and approves it in one message. It counts for the changed Plan while it is the last thing the person wrote, and the agent says with `--changed` what it changed; the App shows that beside their words. The single word "Approve" is QualityLayer's own command for the version shown and carries nothing further. The final review has no such exception. For the pull request it is the opening of the final review, so one message may approve and ask for the pull request. For a change made after the approval it is the time of that change.
- **What for.** The stop that waits. "Approve the root cause" while Reproduce waits is refused and names Reproduce. An archive names its task where the chat is about another one.

**Words typed into the agent's question dialog** are never booked by QualityLayer as an approval or a change request: the agent reads them and runs `gate decide approve` or `gate decide changes` with `--asked`. Only a click on one of QualityLayer's own choices decides by itself. The agent words the question in the person's language, so the label decides: a dialog of one question, asked after the stop opened, that offers QualityLayer's choices for this stop, all of them, unrenamed and no others, and that the client's record says the person answered. A dialog with other choices never approves by a click, nor one that ran out of time. Under QualityLayer's exact question a click also counts where the record names no person (Grok, GitHub Copilot, the App's Conversation view). The words count from when the dialog opened, so an answer to an older question decides nothing, and neither do words QualityLayer already saved as the answer to another question. A choice, its label and the question are the agent's text and never count. Each client's own record says what is typed (`session-proof-answered-by.ts`, `session-proof-labels.ts`, `session-proof-codex-answers.ts`):

- **Claude Code:** `permissionDecision` names the person (`user_temporary`). Refused are answers of a hook or a host, a dialog that ran out of time (`afkTimeoutMs`), a dismissed one, answers written into the agent's own call, a helper's dialog, and an older client that names nobody.
- **Codex:** the text behind `user_note:`, in the tool's result or in the `verified_answer` Codex keeps when its agent asks from a script. Codex has a second question tool that does not wait (`request_user_input_async`): its answer comes as a `send_user_message_question_reply` message that repeats the agent's question. It is read as that dialog's answer, never as a message, so nothing of the agent's question passes for the person's words. Codex closes a dialog when its turn ends (0.180, seen in a real session); the agent is told which tool waits, to stay in its turn, and to tell the person to answer in words when it closed.
- **Pi, OpenCode, Antigravity:** an answer that is none of the offered labels; from a list that takes several choices only where the record keeps them apart. Antigravity's needs a record of at most 8 MiB.
- **Grok, GitHub Copilot, Oh My Pi:** not counted, for no record proves such words; the person says it as a message. Cursor has no dialog. An answer typed in the App's Conversation view reaches Claude Code through a hook and is not counted either.

The whole message is kept with the decision: `asked` in `gate.json`, or a `decided_in_chat` event for a factory's own stage. What counts is said where the command is offered: any clear go-ahead for what is shown now; an answer to a question, a wish for a change, a condition that is not met yet or a request for the pull request alone is none; when in doubt the agent asks once.

A message that is only "approve" is recorded by the prompt hook without the agent, as before. Deleting for good, permission settings, triggers and words for another session still take whole sentences.

`ship create` before the final approval creates nothing and names the approval as the missing step. After it, it finds the session's own task again, commits exactly the approved files, pushes their branch and opens the request under the factory's `pr` settings: draft or ready, target, reviewers, title length and words. On a host where QualityLayer opens no request it commits and pushes, and the reply names the host, the page and the text. The agent opens the request there with the person's own tool, or the person does, and `ship create --opened <address>` with the same words keeps its address. It takes one from the Plan's approval on, for words said at any time in the task: it records the address and approves nothing, and the final approval, still needed for all else, goes with that request instead of offering another. Only an https address of a request in the task's own repository on that host is kept, rebuilt from its parts; the host is asked nothing, so nothing is said of its checks or its merge.

**The click on "Approve and open a pull request" in the agent's dialog is the person's word for that request** (`src/core/gate/request-picked.ts`). `ship create` then needs no `--asked`. It reads the click again from the client's own record of the session that runs the command, as the approval was proven, and stricter: the record names the person, except Grok's and Copilot's, which hold only what the person answered. A hook's answer (also from the App's Conversation view), a dialog that ran out of time, one that was asked before this review opened or after its decision, "Approve" alone and a choice of the agent's own wording do not count, whatever QualityLayer's own files say. The click holds for exactly that approval: not after a later one, not once the task was reopened, not when the branch or the place it goes to changed since the question, and not once a request came of it. What changed after the approval is stopped as always, and shown first.

A commit takes only the approved files. A build that moves to another checkout does not call what is staged there, or was changed there before the task, its own. An approved file that was changed or staged before the build, or that no record names, is said before the commit: in the reply to the approval, in `ship`, in `ship status` and on the sheet.

## Event-driven wake · approved 7 December 2026

Opening a gate or asking questions ends the agent's turn cleanly without requiring a blocking `qualitylayer wait` loop. App mutations (`POST /gate`, `POST /turn/answer`, `POST /verify-feedback`, `POST /needs`) invoke the server wake coordinator (`task-wake.ts`): live idle managed runs receive the structured update directly, stopped/idle-exited managed runs auto-resume on their recorded `nativeSession`, and external IDE/terminal sessions receive durable hook pickup (`pending-wake.json` on the next `UserPromptSubmit` / `PreToolUse` / `Stop` hook) alongside one-click **Continue in QualityLayer** session takeover.

Everything an agent ends its turn for wakes it, however it settles: a second opinion or a panel on the Plan or the change that has findings, has none, could not run or ran out of time; the answer to a batch or to one question; Tell me more; a need marked set. Each wake says what happened and names the next command. Reopening the Plan gate, or reading the answer, clears the wake it answers.

A session outside the App has no such wake, so its reply names a wait: `question poll --wait` for answers, `gate wait` for a decision or a review. Where a background command that ends starts the agent's next turn (`core/agents/wakes.ts`: Claude Code, OpenCode, Grok, Antigravity, Copilot), the agent starts one wait in the background and ends its turn; the wait has no time limit. It ends when there is something to say, when the task is archived or gone, or with the agent that started it, and a wait that is stopped takes no answer. Codex starts the same endless wait and polls it inside its turn. Any other agent repeats a wait of nine minutes inside its turn, and tells the person once that any message brings it back. An agent the person starts in one of the App's own terminals counts as outside the App.

Tasks support three explicit gate modes (`two-gates` default, `verify-only` skipping the Plan's approval once no question to the person is open, and `autonomous` running end-to-end through Verify without blocking gates).

## Questions asked in the person's own agent

A terminal-configured question returns its existing single native picker request to the
lead. Presenting it is still the lead's job. The App shows the same question to read, bound
to its stable identity and specific revision, and takes an answer only once the asking
session has ended. The place for questions and the place for approvals are set apart from
each other.

A native presentation state requires a matching native record for the bound question,
session, exact text and choices, and current asked time. Saving an open question, printing
picker instructions or receiving hook arguments is not presentation evidence. A matched
native picker result settles the current question; an owner's App answer does so only after
the asking session ended. A late answer reads its exact receipt or refreshes
the changed question. Such an App answer goes through the existing
authenticated poll or wait pickup, keeping its identity across retries without repeating
the native ask. Saved, native presentation, picked up and acted remain distinct.
An absent terminal action neither closes the question nor creates a result.

In Verify the producer's need remains a prerequisite until the agent records the needed
decision or evidence request. An open permission need cannot grant spending. A structured
budget request binds the exact item, amount and current revision and records the owner's
explicit choice. An evidence request can carry the owner's redacted error or link without
requesting credentials. Neither action changes a checklist verdict, marks a need resolved,
or approves the final change. The actual judge still verifies the evidence and records
its result.

A decision of the person is asked with `question ask` before the Plan's approval, money and limits too: one that only stands on the drawn page or in the chat text is not asked. The task's text says so, and `next` names the command once more while the approval waits (31 December 2026). These are words, no check.
