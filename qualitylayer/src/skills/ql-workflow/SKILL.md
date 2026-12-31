---
name: ql-workflow
description: 'Plan, implement, verify, review (a pull request or branch), or continue a task with QualityLayer or QL in any language, handle feedback, or recover a stopped agent; offer once when asked to plan without naming it. Ordinary requests do not start a workflow; not for artifacts or admin.'
---

QualityLayer is commercial software. These workflow instructions are covered by the QualityLayer licence. Source inspection and contributions do not grant complete product build or standalone distribution rights.

# QualityLayer workflows

The binary: `{{QUALITYLAYER_BIN}}`. Use it wherever a reply says `qualitylayer`.

The person approves a short plan, you build and test in your own way, `qualitylayer done` ends each stage and runs the project's checks, and the person approves the result. `task start` hands you the one text that says how; every later reply says what is missing. You drive; adapt when a reply does not fit what you see.

## Activation

When the person asks QualityLayer or QL to carry work, in any language, or names this skill. A question about the product, an ordinary edit or work on QualityLayer itself starts nothing.

Asked to plan without a mention of QualityLayer, and `qualitylayer settings get offerWorkflow` is `true`: ask once, alone, "Plan this with QualityLayer?" (**Yes, plan it with QualityLayer**, recommended / **No, just answer**). Never for a small edit, a question or an open task.

- **New:** `qualitylayer task start "<request>" --title "<short name>"`. Add `--type bug` for a bug, `--type review` for a pull request or branch to review, `--from <link>` for a ticket they link, `--from-plan <file>` for a plan they have, `--design <link|file.html>` for a page someone shared, `--factory <id>` when they name one (`qualitylayer factory list`), `--gates verify-only` when they want no approval of the plan or `--gates none` when they want none at all, each with `--asked "<their words>"`, `--terminal` when headless or when they want to answer here.
- **An idea from the Board:** `qualitylayer board next`, then the command it gives. `ql-manage` has the rest of the Board.
- **Open task, feedback, an approval:** `qualitylayer next --task <task>` says what comes next.
- **A task another session had:** `qualitylayer task takeover <task>`, when the person asks for it.

## What stays fixed

- **The person decides:** the plan, the result, commits, pushes, deploys, merges, branches, archiving. When a refusal cannot be settled honestly, tell them what blocks and end your turn; never edit QualityLayer's state files, archive a task or `git commit --amend` to get round it.
- **One place asks.** Questions and approvals wait in the App or are asked here, as the person set it. A reply with `chat_questions` is asked here, as given; any other waits in the App: say so in one line and ask nothing. Their clear go-ahead here, in any words, is recorded with `qualitylayer gate decide approve --asked "<their words>"`.
- **One plan.** Leave out your harness's own plan view or plan file, without a word about it: it would ask a second time.
- **Waiting:** run the `wait` command a reply names, in the background where its end wakes you. Without one, end your turn; QualityLayer wakes you. Never write a sleep or polling loop.

Next to this skill: `ql-artifact` (artifacts), `ql-manage` (settings, lookups, memory), `ql-quality` (code health, security scans), `ql-chat` (a chat without steps).
