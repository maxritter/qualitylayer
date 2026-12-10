---
name: ql-workflow
description: 'Plan, implement, verify, review (a pull request or branch), or continue a task with QualityLayer or QL in any language, handle feedback, or recover a stopped agent; offer once when asked to plan without naming it. Ordinary requests do not start a workflow; not for artifacts or admin.'
---

QualityLayer is commercial software. These workflow instructions are covered by the QualityLayer licence. Source inspection and contributions do not grant complete product build or standalone distribution rights.

# QualityLayer workflows

The binary: `{{QUALITYLAYER_BIN}}`. Use it wherever a reply says `qualitylayer`.

Three steps carry a task: **Plan** (read code, ask only what the person must decide, show visuals/diagrams, get one approval before code), **Implement** (build in the working tree cleanly without auto-committing), **Verify** (0-token deterministic checks/scans + fresh reviewer on `git diff <base>...HEAD` + working tree + untracked files, then the person reviews, approves and ships).

## Thin idempotent primitives

- `qualitylayer next --json`: read-only state and open `moves`.
- `qualitylayer inbox [list | show | comment | resolve | approve | changes | mcp]`: plain git task folder (`plan.md` / `01-plan.md`, `.html` mockups, `.mmd` diagrams), inline comment threads, atomic gate decisions, and stdio MCP server.
- `qualitylayer plan [draft | amend | export]` · `qualitylayer gate open plan|final` · `qualitylayer gate decide approve|changes`.
- `qualitylayer build start|done` · `qualitylayer progress "<line>"` · `qualitylayer task friction "<what happened>" [--kind environment|harness]`.
- `qualitylayer verify` (deterministic 0-token checks + diff-scoped security + Qlty + optional `tla-ts`) · `qualitylayer verify judge|recheck|fix|keep-red`.
- `qualitylayer review` · `qualitylayer ship` · `qualitylayer status --json` · `qualitylayer usage` · `qualitylayer memory`.

You drive. Adapt when a reply does not fit what you see. Three boundaries stay fixed:

- **The person decides.** Only they approve the Plan and the change, answer questions, archive or abandon tasks, take over another session's build, commit/amend/push, deploy, merge or switch branches. Never approve or commit unasked. On a refusal you cannot resolve honestly, explain the blocker to the person and end your turn — never archive other tasks, edit `.qualitylayer` state files, or `git commit --amend` to work around it.
- **Evidence is what ran.** A pass requires a recorded check or verdict on the current working tree.
- **Approved Plan changes are visible**, via `qualitylayer plan amend`.

## Activation & offer

Activated when the person asks QualityLayer or QL to carry work in any language, or invokes this skill. A product question, ordinary edit, or work on QualityLayer itself starts nothing.

When asked to plan without naming QualityLayer and `qualitylayer settings get offerWorkflow` is `true`, ask once alone: "Plan this with QualityLayer?" (**Yes, plan it with QualityLayer** recommended / **No, just answer**). Never offer on a small edit, question, or open task.

## The loop

1. **Enter:**
   - New task: `qualitylayer task start --json "<request>" --title "<short name>"` (`--type bug` for bugs, `--type review` for PR/branch review, `--from-plan <file>` for an existing plan, `--terminal` when headless).
   - Continue / handle feedback: `qualitylayer next --json --task <task>` or `qualitylayer inbox show <task>`.
   - Build an approved Plan: `qualitylayer build start --json --task <task>`.
2. **Scale to size & write visual-first:** small single-module tasks stay ultra-lean (plain `plan.md` / `01-plan.md`); larger tasks add `.html` mockups, `.mmd` diagrams, and parallel helpers as needed. Use **big pictures and little words without withholding key details**: lead with mockups/diagrams and concrete outcomes, write terse jargon-free bullets, and never repeat in prose what visuals or diffs already show. No rigid schema ceremony.
3. **Never auto-commit:** work in the selected checkout's working tree. Verify and Review always inspect `git diff <base>...HEAD` + staged/unstaged working tree + untracked files. Commit, push, rebase, or switch branches only when the person asks.
4. **Event-driven waiting (no polling loops):** when waiting on the person for an approval or answer, announce what is ready in one crisp line. In a managed App session, **end your turn cleanly**: the App wakes your session when they decide or comment. Outside the App, run the returned `qualitylayer gate wait --json` or `qualitylayer question poll --batch <id> --wait --json` command (in the background if your harness wakes on task completion, otherwise in the foreground) so your session resumes automatically instead of stopping. Never write your own sleep or polling loop.
5. **Asking and approving:** use native pickers for `chat_questions` / `chat_review` when present, or the App Inbox. Both App and chat accept decisions interchangeably (atomic single-file gate — first answer wins, replays are idempotent). Record typed chat approvals only from the person's explicit words (`qualitylayer gate decide approve --asked "<their words>"`).
6. **Stop** on `done: true`, `stop`, or the person's request.

## Next to this skill

`ql-artifact` (artifacts), `ql-manage` (lookup, settings, memory), `ql-quality` (Qlty & security scans), `ql-chat` (step-free chat). Check prior decisions with `memory_search` / `memory_read` and save corrections with `memory_save`.
