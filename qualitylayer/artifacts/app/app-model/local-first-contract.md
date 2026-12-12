# Local Tasks, Chat and Artifacts

## Approved: the App answer roundtrip

Approved scope. Targeted PTY checks and compiled-App keyboard/pointer navigation are qualified. One real Codex 0.168 conversation on Terra/high verified active-wait pickup, one idle-batch handoff and explicit Stop retaining saved answers for manual recovery. The open Agent sidebar used its existing **Resume previous session** action. Other native clients/models, detailed receipt-wording parity and the final model/export join remain separate checks. The behavior is in the existing Workflow Plan page, `plan.html#answer-continuation`; no new App page or control is introduced.

Completing a question batch in the App may continue only its existing Plan. A live
waiter takes the saved answers normally, with no second input. If that same
planner's turn ended naturally and it is idle, one ordinary native input asks the
same task, run generation and native conversation to read the saved batch and
continue. It uses the current model, effort, permission policy and account. It
creates no task, session, answer, approval or new scope.

A person's pause or Stop prevents automatic continuation. A working turn, open
native question or permission is not interrupted; a changed conversation receives
no input. Answers remain durable. Failed or uncertain input is recorded honestly
and uses explicit existing Continue, without an automatic retry loop.

Plan approval also prevents continuation. Its authority is checked after the
host connects and through the actual native submission. Each guarded write
shares the existing approval lock; neither the connection nor the paste-to-Enter
pause holds that lock. Approval saved during either interval prevents Enter.
A cancelled handoff may leave pasted, unsent text in the native input box. It
does not erase the person's composer or retry; transport acceptance is not
recorded until the native submission is accepted.

The handoff record binds one attempt to the completed batch revision,
task, run generation and native session. Wait pickup and idle handoff have one
owner, so they do not both send the same answers. Saved, transport accepted,
native pickup and the planner's answer-bound reply remain distinct. No physical
exactly-once delivery is promised after a process or transport failure.

Receipt words: **Answers saved** after persistence, **Sent to the planner** after
native input acceptance, and **Answers saved · Plan paused** after an explicit
pause or Stop. Before meaningful Plan content is ready, a working agent shows **Writing the Plan**
and **The Plan opens here when it is ready.** A quiet or stopped agent shows
**Draft** with its existing recovery controls. The activity chip remains current. A failed or uncertain handoff says **Answers saved ·
continue the planner**, retaining the existing recovery control.

Max approved automatic continuation with normal agent billing. Answer submission authorizes
only this Plan continuation, never implementation, pushes, deploys, permissions
or either human approval. The Workflow proposal owns the question lifecycle;
this App contract owns the truthful receipt and activity wording. This approval
adds no other continuation authority.

The existing Your turn control opens the current step from a task artifact and
focuses its visible pending question when that question is present. The request
belongs to that task, step and pending batch or question; navigating away,
completion or replacement of that turn, or a new focus choice cancels it. It is
consumed once and cannot focus a future unrelated question.
A Plan still waiting for review or planner work
does not present an available approval, in either App or terminal handoffs.

## Existing local-first contract

Home and Artifacts are the App's two places. Home lists the person's own questions,
approvals, tasks and agent sessions. Chat and the three-step task workflow (Plan,
Implement and Verify) remain available through New. Plan and the final review in
Verify keep their separate, revision-bound approvals.
A request to an agent never answers a question, approves a revision or changes scope.
Personal machines, paired browsers, local authentication, SSH and tunnels remain.
Business and Enterprise are commercial licence levels, not collaboration workspaces.

Task and artifact sidebars have Conversation, Terminal and Files in that order. They
show the same native session and keep its existing input, question, permission,
attachment, queue, retry and recovery behavior. Unsupported input exposes a terminal
or copy handoff. No artificial message is written into the native conversation record,
and nothing is submitted to terminal input until the person explicitly sends it.

Marking is how a person talks to the task's agent about something they see (Max,
11 November 2026; ask-plan.html, ask-artifact.html, ask-code.html, ask-sent.html).
Selecting Plan or Review text, or clicking, dragging or Shift-clicking code line
numbers in the Review workspace opens a quick field right there. An artifact works
normally until Feedback is explicitly armed for one spot or area. Completing that
mark disarms Feedback; Cancel or Escape leaves the page interactive. Selected
artifact words offer a Feedback chip: selecting or copying them alone opens no
field. Keyboard users use that chip, Shift+F10 on selected document words or the
workspace's Lines field. The field shows the place and a short quote, grows to six
lines, takes pasted images and other files, and names where it goes. Enter sends;
Shift+Enter starts a new line; Escape returns focus to the mark.

Send puts the person's words, their files and the marked place (page, stable
section, lines, spot or region, quote and source revision) into the task's current
native session: its Conversation sends or queues it as if typed there, and a session
shown as a terminal has it typed in. The field becomes a status at the same spot:
Sending, then In the agent's conversation or Typed into its terminal, or Queued while
the agent finishes a step; Open shows the session. A message that does not arrive
brings the field back with the words and files kept and Try again. The sent turn
reads as a compact chip (place and quote; it goes back to the passage) above the
words and files, with an accent edge for a moment. A stopped session resumes and
takes the message: that is how a planner wakes. The routing target uses the executing
API endpoint origin, without a query or pairing token. A standalone artifact's mark
opens its own Conversation with the place as context, through its existing native
launch prompt and controls. Nothing is sent without the person's explicit Send.

A native question or permission remains authoritative. Its answer text/files
are separate from ordinary drafts. Native Submit carries the matching question ID,
answer text, selected choices and actual answer file references together. Rejected
or expired submission keeps the answer and files; switching to Terminal and back
retains the same answer. A successful modeled acceptance is distinct from provider
delivery. Incoming context is held until the question
or permission ends; it never overwrites or answers that native request, and no
approval loop is added. Changing the viewed revision does not rewrite an older
draft's context or confer authority.

Files keeps documents, artifacts, reviews and records. Artifact metadata, source
editing, revisions, recovery, rename, independent copy, archive and local browser
preview remain available from Files and artifact actions. There are no human
recipients, Team space, Share action, public links, Feedback tab or thread controls.
Hosted Claude artifact publication and comment import are retired; Claude Code
remains an ordinary supported native agent.

Earlier feedback threads are kept, never deleted, and appear only as private
read-only history under Files (Earlier feedback, folded): where each was, the quote,
the remark and the agent's answer; once archived by the explicit migration, with
their safe local attachments. That history is inert: reading it never sends a
message, starts an agent or changes an approval.
The Earlier feedback count uses the existing 12 px disclosure/count text role,
with the full count readable beside the label; the browser's smaller-text default
does not reduce it below that role.
Real question answers and approval/revision evidence retain their current authority
and identity through their dedicated retained records.

The local memory catalog is authoritative. Optional project Git storage exports
eligible project lessons; anyone with repository access can read them. Export never
adds, commits, pushes or pulls. Personal lessons, private answers, credentials,
transcripts, native session identity and Pilot imports stay outside export. Existing
exports, origins and consent choices remain intact.

Restore from repository is an explicit action, separate from reactivating an
individual retired lesson. Search, saving and session startup never ingest repository
records. Restore preserves lesson identity, origin, revisions, retirements and
replacements, and a missing file never retires local data. Conflicts preserve both
versions. An explicit revision-guarded choice creates a revision covering both
histories; a stale choice cannot overwrite a later edit. Repository text is
historical evidence with no instruction or approval authority.

The canonical state pages reuse the existing App Model shell, conversation,
artifact and Settings controls. Illustrative state controls do not send messages,
write files, access providers or establish production parity. Changed pages remain
planned until the implementation is compared at real consumer widths in both themes.

## Consolidated v14 scope and later work

`v14-scope.html` is the current contract index. Review settings, direct planner
controls, task-local Extra planners and link intake retain their canonical pages;
old copied shells and seven-step examples do not override them. GitHub-only Plan
presentation and acceptance as actually run belong to the three-step Workflow model.

Machine Setup and Continue in another agent remain explicitly unbuilt after-v14
designs. Setup retains official installers over the person's SSH access, sign-in
in the machine's terminal, discovered repositories and the chosen first project.
Cross-agent continuation retains the same Plan, answers, checkout and approvals,
actual available agents/models/usage and a safe switch boundary; it never fabricates
native history or silently changes permissions. Same-agent native resume remains
a distinct existing capability. Automatic Lean thresholds and build-session
recommendations are studies, not current defaults.

The unsolicited heavy-task token warning is retired. The App shows actual usage,
cost and context-window readings without a threshold toast, warning line or
warning setting. Actionable provider and quota errors remain visible. Explicit
CLI/API token annotations retain their existing reporting contract.

Home and the task sidebar follow the recorded build lead after a fresh handover. The stopped planner no longer supplies the activity for that build.
