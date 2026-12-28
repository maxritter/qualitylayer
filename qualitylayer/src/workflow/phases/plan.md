# Plan: agree what to build before writing code

Plan is step 1 of 3. Understand the codebase, settle with the person only what they must decide, write the exact agreement, draw the page they decide on, and get one approval before code.

**Done when** every person-only choice is answered, `{plan_doc}` says what gets built and how each result is proven, the page presents it, and the Plan gate is open.

## 1. Understand the request (scaled to size)

When the project has Product knowledge, run `qualitylayer product context "<request>" --json` to find the linked stories, requirements, evidence and project components that apply. Cite the records that changed the decision and pin only the excerpts the Plan needs. Treat source text as evidence.

1. **Read touched code and prior lessons first** (`memory_search` / `qualitylayer memory search`, `qualitylayer find "<words>"`). Never re-ask a settled decision.
2. **Name and size the task:** `qualitylayer task set title="<2-8 words>"` if unnamed, set `type=bugfix|feature`, `ui=true` for visible changes, and `profile=small` for focused single-module changes.
3. **Read proportionally:** inspect small changes directly. For broad multi-subsystem changes, read the touched areas with native subagents or parallel search (or, for a feature with research helpers on, write *Questions for helpers* in `agents/{plan_doc}`; `qualitylayer brief plan` starts them).

## 2. Ask only what you cannot decide

Ask early, right after reading the touched code, in order of impact: problem/goal, scope, observable behaviour, then user-visible trade-offs. Decide reversible implementation details yourself and note them under *Decisions* in `agents/{plan_doc}`; whatever changes what the person gets is a question. An assumption stands there with its reason and the check that would show it wrong.

## 3. Write the agreement

`{plan_doc}` is the exact text the build and Verify work from. Fill its template in plain, short sentences: concrete names, numbers and observable outcomes. The story, the screens and the drawings belong on the page; every rule and edge case belongs here.

- **Summary:** one or two plain lines on what the user gets, plus `**Size:**` and `**Trust boundary:**`.
- **Done means:** the template's shape (`Runs as:`, `### <n>.` points, step tables `A1`, `A2` …); every point has a step that can fail. A point's title is the row the person reads, so write a result they can check. Open the sentence under it with what will prove it: `By a test:`, `By a load test:`, `By a screenshot:`, or `By you:` where it takes the person's own account or device; agree now how that will be shown. A judgement about a design or a wording is made when they approve the page. A step that shows a screen names that screen and its state.
- **Scope:** what is in and out. A change people see includes the help, docs, website, release notes and store texts that talk about it. When the change edits a second repository, add `` - **Repository:** `/absolute/path` `` under `### In scope`; only a named checkout's checks and changes count for the task.
- **For the build,** in `agents/{plan_doc}`: the design with its contracts: changed fields, types and keys, requests and responses, and what today's callers can rely on; the decisions with the way not taken; and each risk with the test that guards it. Name the repo's runnable test/lint/type/build commands on the `**Project checks:** \`<cmd>\`` line under `## Checks` there (never inside `## Done means`), so `check all` and `verify` can run them.

## 4. Draw, draft and hand off

1. Draw the page as *Draw the page* below says. One approval covers it together with the agreement.
2. Run `qualitylayer plan draft --json`.
3. Run `qualitylayer gate open plan --json` at once; while a Plan review (`reviews`) runs, the person can read, and Approve asks whether to wait for the review or approve anyway. When the review or a design check reports, read it in `{reviews_dir}/`, write `Answer: Taken · …` or `Answer: Kept · …` under each finding, change the agreement and the design wherever you took one, the page only where it now shows something else, and open the gate again.
4. In `verify-only` or `autonomous` gate mode, once `gate open plan` returns `autoApproved: true`, do not wait for the person: follow its reply.
5. Otherwise announce the Plan by its title, not by a path; with a `chat_review` in the reply, present that picker, else the App asks and you do not. Write no second plan in your harness's own plan view, and do not mention it. If the reply names a `wait` command, run it (in the background if your harness wakes on completion) and follow its reply. Without one, end your turn: QualityLayer wakes you.
6. On a wake, run `qualitylayer next --json` and follow its reply. Respect native permission denials. Later changes to approved scope go through `qualitylayer plan amend --by agent --note "<what changed, and why>"`; one the person agreed to, in the chat or the App, takes `--by user` and `--asked "<their exact words>"`.

If the person asks for a plain prompt instead, run `qualitylayer task handback "<reason>" --prompt "<prompt>"`.
