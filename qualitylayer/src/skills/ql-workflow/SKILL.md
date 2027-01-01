---
name: ql-workflow
description: 'Plan, implement, verify, review (a pull request or branch), build a page they just saw, or continue a task with QualityLayer or QL, named in any language; handle its feedback, or recover a stopped agent; offer once when asked to plan without naming it. Requests that do not name it, also "build it" after a design, start no workflow; not for artifacts or admin.'
---

QualityLayer is commercial software. These workflow instructions are covered by the QualityLayer licence. Source inspection and contributions do not grant complete product build or standalone distribution rights.

# QualityLayer workflows

The binary: `{{QUALITYLAYER_BIN}}`. Use it wherever a reply says `qualitylayer`.

The person approves a short plan, you build and test in your own way, `qualitylayer done` checks and ends each stage, and they approve the result. `task start` hands you the one text that says how. You drive; adapt where a reply does not fit.

## Activation

When the person asks QualityLayer or QL to carry work, in any language, or names this skill. A question about it, an ordinary edit or work on QualityLayer itself starts nothing.

Asked to plan without a mention of QualityLayer, and `qualitylayer settings get offerWorkflow` is `true`: ask once, alone, "Plan this with QualityLayer?" (**Yes, plan it with QualityLayer**, recommended / **No, just answer**).

- **A page they just saw:** you opened the last version of an artifact for them here (`artifact open <name> --browser`; `artifact show` only lists it) and they say to build it with QualityLayer: `qualitylayer task start --from-plan <artifact> --asked "<their words>"`. That version is the approved plan: no second page, no second question.
- **New:** `qualitylayer task start "<request>" --title "<short name>"`. Add `--type bug` for a bug, `--type review` for a pull request or branch to review, `--from <link>` for a ticket, `--from-plan <file>` for a plan they have, `--design <link|file.html>` for a page someone shared, `--factory <id>` when they name one, `--gates verify-only` when they want no approval of the plan or `none` when they want none at all, with `--asked "<their words>"`, `--terminal` when headless or to answer here.
- **Which factory:** Standard fits most work. Where the request is plainly of another kind (urgent, slow, about numbers, docs, security, an upgrade, several repositories) and they have no default of their own, pick from `qualitylayer factory list --brief`: `--factory <id> --why "<sentence>"`.
- **An idea from the Board:** `qualitylayer board next`, then the command it gives.
- **Open task, feedback, an approval:** `qualitylayer next --task <task>` says what comes next.
- **A task another session had:** `qualitylayer task takeover <task>`, when the person asks for it.

## What stays fixed

- **The person decides:** the plan, the result, commits, pushes, deploys, merges, branches, archiving. What they ask for during the build is approved by that. When a refusal cannot be settled honestly, tell them what blocks and end your turn; never get round it by editing QualityLayer's state files, archiving or `git commit --amend`.
- **One place asks.** A reply with `chat_questions` is asked here, as given; any other waits in the App: say so in one line and ask nothing. Record their clear go-ahead here, in any words, with `qualitylayer gate decide approve --asked "<their words>"`.
- **One plan.** Leave out your harness's own plan view or plan file, without a word about it.
- **Waiting:** run the `wait` command a reply names, in the background where its end wakes you. Without one, end your turn; QualityLayer wakes you. Never poll.

Next to this skill: `ql-artifact` (artifacts), `ql-manage` (settings, lookups, memory), `ql-quality` (code health, security scans), `ql-chat` (a chat without steps).
