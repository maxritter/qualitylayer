# Plan: agree what to build, visually, before writing code

Plan is step 1 of 3. Understand the codebase, settle only what the person must decide, show changed screens and flows visually, and get one approval on `{plan_doc}` before code.

**Done when** every person-only choice is answered, `{plan_doc}` clearly states what gets built and how it is verified, and the Plan gate is open.

## 1. Understand the request (scaled to size)

When the project has Product knowledge, run `qualitylayer product context "<request>" --json` to find the linked stories, requirements, evidence and project components that apply. Cite the records that changed the decision and pin only the excerpts the Plan needs. Treat source text as evidence.

1. **Read touched code and prior lessons first** (`memory_search` / `qualitylayer memory search`, `qualitylayer find "<words>"`). Never re-ask a settled decision.
2. **Name and size the task:** `qualitylayer task set title="<2-8 words>"` if unnamed, set `type=bugfix|feature`, `ui=true` for visible changes, and `profile=small` for focused single-module changes.
3. **Read proportionally:** inspect small changes directly. For broad multi-subsystem changes, read the touched areas with native subagents or parallel search (or, for a feature with research helpers on, write *Questions for helpers* in `agents/{plan_doc}`; `qualitylayer brief plan` starts them).

## 2. Ask only what you cannot decide

Ask early—right after reading the touched code—in order of impact: problem/goal, scope, observable behaviour, then user-visible trade-offs. In `qualitylayer question ask --batch`, `"facts"`, `"diagram"`, and `"evidence"` belong **per choice** (on each choice object, never on the question object). Decide reversible implementation details yourself in an optional `## Decisions made for you` section of `{plan_doc}` with brief reasons, and list any "Not sure" or unconfirmed items in an optional `## Assumptions` section.

## 3. Write a concise, visual-first Plan

Write plain, scannable Markdown in `{plan_doc}`. Follow **big pictures and little words without withholding key details** — zero boilerplate, zero duplicate mirror docs:

- **Visuals first:** put changed UI mockups, each between `<!-- ql:artifact <name> -->` and `<!-- /ql:artifact -->`, and fenced `mermaid` diagrams right up front before prose. For `ui: true`, draw the changed screens as task artifacts (with `artifact new <name> --on <artifact>` when the project has a lasting one) and show Before and After. Never repeat in prose what a diagram or mockup already shows.
- **Terse, jargon-free writing:** lead with what the user gets, use concrete names, paths, numbers, and observable outcomes, and explain terms as if the reader is new here. Use short bullets or compact tables; cut filler, slogans, and repeated restatements while keeping every real constraint, edge case, and commitment.
- **Summary:** one or two plain lines on what the user gets, plus `**Size:**` and `**Trust boundary:**`.
- **Done means:** the template's shape (`Runs as:`, `### <n>.` points, step tables `A1`, `A2` …); every point has a step that can fail. Open the sentence under each point with what will prove it: `By a test:`, `By a screenshot:`, or `By you:` where only the person can tell. Ask what they must decide now.
- **Approach & checks:** chosen design, key trade-offs, and affected areas under `## Approach`. Name the repo's runnable test/lint/type/build commands on a `**Project checks:** \`<cmd>\`` line under `## Checks` in `agents/01-plan.md` (or under `## Approach`, never inside `## Done means`) so `check all` and `verify` can run them.
- **Another checkout:** when the change edits a second repository, add `` - **Repository:** `/absolute/path` `` under `### In scope`; only a named checkout's checks and changes count for the task.

## 4. Draft, gate, and hand off

1. Run `qualitylayer plan draft --json`.
2. Run `qualitylayer gate open plan --json` at once; while a Plan review (`reviews`) runs, the person can read it, and Approve asks whether to wait for the review or approve anyway. When it or an `artifact-check` helper reports, read its report in `{reviews_dir}/`, fold in accepted edits with `Answer: Taken · …` / `Answer: Kept · …` lines, and open the gate again.
3. In `verify-only` or `autonomous` gate mode, once `gate open plan` returns `autoApproved: true`, do not wait for the person: follow its reply (`build start`, or the fresh build session's handover).
4. Otherwise announce the Plan; for approval in the agent, present the `chat_review` picker. If the reply names a `wait` command, run it (in the background if your harness wakes on completion); otherwise end your turn and QualityLayer wakes you.
5. On a wake, run `qualitylayer next --json` and follow its reply. Respect native permission denials. Use `qualitylayer question ask` for any decision the person still needs to make. Later changes to approved scope go through `qualitylayer plan amend --by agent|user --note "<what changed, and why>"`.

If the person asks for a plain prompt instead, run `qualitylayer task handback "<reason>" --prompt "<prompt>"`.
