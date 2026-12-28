# Conversation footer, live status and model identity (12.9)

## Queued messages and view lifetime

A queued message belongs to its run and native conversation, not to the mounted Conversation view.
Switching to Terminal, opening another task or evicting an inactive viewer keeps its ordered text and
original attachment references in the existing bounded draft cache. Returning shows the same queue;
when the current turn is over, that Conversation can send it once. Terminal does not need a hidden
Conversation renderer or a new background poll merely to retain the queue.

A restarted generation or a different native conversation must not receive an old queue automatically.
Its messages remain available as kept drafts. A message sent to a stopped session is the exception: the
session continues for it, and it waits in the same stored queue and goes along into the session that
comes; when that does not continue, it goes back. After the App was loaded again, queued words come back
into the message box, in front of what was typed there. Where one draft cannot hold all of their files,
they come back as separate drafts under **Switch drafts**. Comments made on a page or on a line of code
never become drafts: they go back to where they were written. The queue row's × says so: **Remove from
queue · keeps the words where you wrote them**, or **in the composer** for words typed there. A refused cache update leaves the original draft or
queue intact. An attachment upload interrupted by leaving the view keeps the queued item unsent;
returning can finish delivery without an old, unmounted composer also sending it. Only the explicit
**Interrupt and send** action interrupts an agent. A newly mounted view waits for its first native
record before releasing a queue; an inventory still loading cannot prune retained messages.

A message already typed into the agent's window (the default **Steer at next step**) keeps its
**Awaiting agent** row the same way. Claude Code holds such a message as queued in its Terminal until
its next step, so Conversation lists it again after a switch to Terminal, another task or a closed
viewer, until the agent's record shows it. After two minutes, an ordinary message that still has no matching user turn shows **Delivery unconfirmed** above its text. **Open Terminal** opens the same session to check delivery. **Copy text** copies the full message without writing into the current draft or sending it. Dismiss removes the notice; a late matching user turn also removes it. Slash commands can complete without a user turn and still age out. The row
lives in the browser only, per run and native conversation (eight messages, sixteen runs); a restarted
generation or another native conversation does not receive it, a run the App no longer lists drops it,
and the message is never typed again.

Agent controls → **Appearance…** → **Conversation** contains **Messages while working**:
**Steer at next step** (default) and **Queue until the turn ends**. The preference is local to
this device. The default passes a plain message through the existing paste-and-one-Enter path for
Claude Code, Codex, Copilot, Pi, OpenCode and Cursor. Their native runtime chooses the safe boundary;
QualityLayer sends no Escape, second Enter, send-now chord or interruption. Grok, Antigravity and an
unknown agent retain the App queue because their immediate paths can interrupt. Their composer says
**This agent receives messages after its current turn.** The explicit queue preference keeps the
same ordered queue for every agent. Questions, permissions, watchers and controller checks retain
their existing authority. Reset appearance restores this preference to its default.

Source is the authority; this records what the three 12.9 fixes promise. No new telemetry, polls or settings.

## 1. Pacing and context are two controls with two targets

- The usage chip (`data-testid="usage-chip"`) and the context ring open the one existing Usage popover.
- The chip opens it focused on its own section, the ring focused on **Context window**. Closing resets to context.
  - Plan chip → section **Plan pacing · <agent>** (the existing limit rows, with the even-pace marker).
  - Key/gateway chip → section **This session** (the existing cost row).
- Plan chip name: `Plan pacing: <window>, N percent used[, ahead of pace] · plan usage compared with time to reset, not a cost · open pacing details`.
  Its tooltip says the same in short words. The popover section carries a one-line explanation.
- The ring keeps its names (`Context N percent used · usage details`; `Context <tokens> tokens · usage details`; `Usage details`
  when neither is known). An unknown window size draws no ring and says "the window size isn’t known for this model".

## 2. Selected model is not the observed model

- `ConversationUsage.model` is the model the person selected: Copilot `session.start.selectedModel`, then
  `session.model_change.newModel`. A routed `session.usage_record.usage.model` never replaces it.
- `ConversationUsage.observedModel` is the model of the latest recorded call. It is cleared when the selection changes.
- The footer chip names the selection. When the observed model differs, or the selection is automatic and a call
  was observed, the popover's **Model** section says "Selected: X · Last call ran on Y" (and, for Auto/Fusion,
  "routed by Copilot"). Nothing is said about plans or entitlements, and no model is hidden.
- Copilot `auto`, `copilot-fusion` and `fusion` are named **Copilot Fusion** (a name only; the id is unchanged and the picker catalog is untouched).
- With no selection in the native record, the footer uses the model saved for that run unless a possible native change still needs confirmation. Continue previous session carries that same saved model into the native launch. The model that served a call remains call metadata.

## 3. Composer activity (between Attach and Interrupt/Send)

One polite `role="status"` (`aria-live="polite"`) with an icon and a short word, from state already derived:

| Derived state | Shown |
| --- | --- |
| unanswered callback approval / `terminalPrompt` permission / `waiting` | **Waiting for permission** (also when the agent is `working`; waiting wins) |
| start-up prompt | **Waiting in terminal** |
| working | **Working** or **Working · <tool>** from the newest tool event without a result |
| connecting / loading / retrying | **Connecting**, **Loading** |
| stopped, read-only, or nothing known | nothing |
| idle and loaded | **Ready** (only when the record has been read) |

Recorded current-stage helpers remain active until completion or the existing four-hour stale-work limit;
three minutes without a new progress line does not mean they stopped. The header uses a motion-aware
ring immediately before the agent mark while work is active. Its popup leads with the helper count and
reported activity when the lead's own turn ended. Permission and human decisions take priority, with a
static waiting indicator. Conversation names native background workers and task helpers using those
same current records; it never infers work from a live process alone.

Pi's completed assistant message (`stopReason: "stop"`) ends its lead turn and makes the loaded
conversation Ready. A tool-use message, an intermediate message without a stop reason, or a newly
submitted user message keeps the turn working. Independently active helpers still keep their own
activity visible after the lead finishes.

A live process alone is never "working". Status words retain their natural width. At narrow widths the existing
action group may wrap rather than clipping Working or hiding the status text. Attach, Take control, Interrupt
and Send remain visible and reachable.

Tool operations keep their icon, operation, truncated target, short result and disclosure on one row when they
fit, including at 320, 360 and 440 CSS pixels in both themes. A bare line count is a result beside the existing
command context, not a standalone QualityLayer headline. Long paths retain their full accessible text and
tooltip; output and details remain reachable. The same renderer applies to all eight native agents.

The lower session pickers and context control never overlap. The model name yields available width and
retains its full tooltip; effort and permission names remain visible. When their minimum widths cannot fit,
the picker fields wrap with their separators while the context control stays beside the first row when room permits. Each
control keeps its 28 px target and full accessible name, including Agent settings, Allow All and long models.

The picker group can shrink within the available footer width. Its fixed effort and permission fields wrap together with their separators, while the model can shorten. A min-content minimum must not force the group outside the footer or move the context ring under an overflowing picker.
