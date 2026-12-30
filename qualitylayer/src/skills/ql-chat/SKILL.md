---
name: ql-chat
description: 'Start or continue a QualityLayer Chat when explicitly asked ("Using QualityLayer, chat about …"). Product discussion, ordinary software requests, and workflows do not activate Chat.'
---

The binary: `{{QUALITYLAYER_BIN}}`

When earlier project decisions matter, search and read relevant lessons again after a fresh
start or compaction. Use `memory_search` and `memory_read`; save reusable corrections with
`memory_save` and `replaces`, and confirm, retire or restore with `memory_keep`. Without those
tools, use the matching `qualitylayer memory` commands described by `ql-manage`. A client without
an automatic lesson hook uses this same CLI fallback.

## Start or continue

For a new Chat (the prompt may say "start chat: <request>"), run
`{{QUALITYLAYER_BIN}} task start --type chat --json "<the person's request>"`.
For an existing Chat, run `{{QUALITYLAYER_BIN}} next --json --task <slug>` first: `request` is the
person's own first message in full. Answer it unless this conversation already has. Select the
exact task with `--task <slug>` on each command. Read the result, then work with the person in the conversation. A Chat has no workflow
steps or approval gates. Keep the agent's native task list current and use its native
picker when a choice needs the person's answer. After your first reply, give the Chat
a short title with `{{QUALITYLAYER_BIN}} chat rename "<title>" --json`.

## Optional tools

Use these only when the person requests the corresponding work:

- **Save the plan:** `{{QUALITYLAYER_BIN}} chat plan save --file <local-markdown> --json`.
  Alternatively use `--text <markdown>`, exactly one input. Save ordinary Markdown;
  retain its wording and line endings. The result names `chat-plan.md` for the Reader.
- **Build:** build the change as you normally do, with your own helpers, or convert the Chat to
  a task when the person asks for that.
- **Checks:** `{{QUALITYLAYER_BIN}} chat check --json` prints the actual
  validation commands. Run those commands yourself under the session's existing
  permissions and retain each exit status. Printing a command does not prove it passed.
- **Independent review:** `{{QUALITYLAYER_BIN}} chat review --json` returns a fresh
  reviewer brief. Start that independent reviewer with only its `brief_file` path.
  Record the returned report with `{{QUALITYLAYER_BIN}} chat review --done --id <id> --report <local-report> --json`.
  If no fresh reviewer is available, state that limitation. Address concrete findings.
- **Artifacts:** use the `ql-artifact` skill for creating, changing and opening artifacts.

## Convert to task

Only when the person requests it (the App's Convert to task), run
`{{QUALITYLAYER_BIN}} chat promote --type feature|bugfix --json`, choosing the kind
they asked for. A running reviewer must finish first, or be stopped through the agent's own
controls and recorded with `{{QUALITYLAYER_BIN}} progress done --agent <id>`. Promotion keeps
this task and conversation and is allowed once. Then run the command in its `then_do`: it gives
you the task's text, to be carried on with `ql-workflow`. The Plan's approval governs subsequent work.
