---
name: ql-workflow
description: 'Plan, implement, verify, review (a pull request or branch), or continue a task with QualityLayer or QL in any language, handle feedback, or recover a stopped agent; offer once when asked to plan without naming it. Ordinary requests do not start a workflow; not for artifacts or admin.'
---

QualityLayer is commercial software. These workflow instructions are covered by the QualityLayer licence. Source inspection and contributions do not grant complete product build or standalone distribution rights.

# QualityLayer workflows

The binary: `{{QUALITYLAYER_BIN}}`. Use it wherever a reply says `qualitylayer`.

Three steps carry a task: **Plan** (read code, ask only what the person must decide, draw the page they decide on, get one approval before code), **Implement** (build in the working tree cleanly without auto-committing), **Verify** (0-token deterministic checks/scans + fresh reviewer on `git diff <base>...HEAD` + working tree + untracked files, then the person reviews, approves and ships).

## Thin idempotent primitives

- `qualitylayer next --json`: read-only state and open `moves`.
- `qualitylayer inbox [list | show | comment | resolve | approve | changes]`: plain git task folder (`01-plan.md` and its artifacts), inline comments and gate decisions.
- `qualitylayer plan [draft | amend | export]` · `qualitylayer gate open plan|final` · `qualitylayer gate decide approve|changes`.
- `qualitylayer build start|done` · `qualitylayer progress "<line>"` · `qualitylayer task friction "<what happened>" [--kind environment|harness]`.
- `qualitylayer verify` (deterministic 0-token checks + diff-scoped security + Qlty + optional `tla-ts`) · `qualitylayer verify judge|recheck|fix|keep-red "<why>"`.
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
   - New task: `qualitylayer task start --json "<request>" --title "<short name>"` (`--type bug` for bugs, `--type review` for PR/branch review, `--from-plan <file>` for an existing plan, `--design <link|file.html>` for a design or page someone shared, `--terminal` when headless or when they want to answer in this chat, `--factory <id>` when they name a factory (`qualitylayer factory list`), `--gates two-gates|verify-only|autonomous` to set this task's approvals instead of Settings).
   - Continue / handle feedback: `qualitylayer next --json --task <task>` or `qualitylayer inbox show <task>`.
   - Build an approved Plan: `qualitylayer build start --json --task <task>`.
2. **Scale to size, draw what the person decides on:** `01-plan.md` stays a short, exact agreement. Wherever the person decides, they read one HTML page you draw for them, led by screens, diagrams and real examples with few words between; the reply says what it is for and how. A small change gets a small page.
3. **Never auto-commit:** work in the selected checkout's working tree. Verify and Review always inspect `git diff <base>...HEAD` + staged/unstaged working tree + untracked files. Commit, push, rebase, or switch branches only when the person asks.
4. **Event-driven waiting (no polling loops):** when waiting on the person for an approval or answer, announce what is ready in one crisp line. If the reply names a `wait` command (`gate wait`, `question poll --wait`), run it (in the background if your harness wakes on completion) and follow its reply. Without one, end your turn: QualityLayer wakes you. Never write your own sleep or polling loop.
5. **Asking and approving:** the person set one place for questions and one for approvals, the App or this chat, and only that place asks. When a reply carries `chat_questions` / `chat_review`, ask here with the native picker; otherwise it waits in the App, so say so in one line and ask nothing here. The task's Plan is the only plan: where your harness has a plan view of its own, or a note asks for a plan file there, leave it out without mentioning it, because its Start button would ask a second time. When the person approves in this chat, whatever waits, record it with `qualitylayer gate decide approve --asked "<their words>"`. Any clear go-ahead of theirs for what is shown now counts, in any words and language ("looks good, build it", "passt, leg los"); an answer to a question, a wish for a change, a condition that is not met yet or a request for the pull request alone is none. When in doubt, ask them once. A pull request they ask for, with the approval or later, is `qualitylayer ship create --asked "<their words>"`.
6. **Stop** on `done: true`, `stop`, or the person's request.

## Next to this skill

`ql-artifact` (artifacts), `ql-manage` (lookup, settings, memory), `ql-quality` (Qlty & security scans), `ql-chat` (step-free chat). Check prior decisions with `memory_search` / `memory_read` and save corrections with `memory_save`.
