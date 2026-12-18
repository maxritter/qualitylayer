# Plan: agree what to build, visually, before writing code

Plan is step 1 of 3. Understand the codebase, settle only what the person must decide, show changed screens and flows visually, and get one approval on `{plan_doc}` before code.

**Done when** every person-only choice is answered, `{plan_doc}` (plus any `.html` mockups or `.mmd` diagrams in the task folder) clearly states what gets built and how it is verified, and the Plan gate is open.

## 1. Understand the request (scaled to size)

1. **Read touched code and prior lessons first** (`memory_search` / `qualitylayer memory search`, `qualitylayer find "<words>"`). Never re-ask a settled decision.
2. **Name and size the task:** `qualitylayer task set title="<2-8 words>"` if unnamed, set `type=bugfix|feature`, `ui=true` for visible changes, and `profile=small` for focused single-module changes.
3. **Read proportionally:** inspect small changes directly. For broad multi-subsystem changes, use your harness's native subagents or parallel search freely to read the touched areas (optional: `qualitylayer brief plan` when a harness has no native subagents).

## 2. Ask only what you cannot decide

Ask early—right after reading the touched code—in order of impact: problem/goal, scope, observable behaviour, then user-visible trade-offs. In `qualitylayer question ask --batch`, `"facts"`, `"diagram"`, and `"evidence"` belong **per choice** (on each choice object, never on the question object). Decide reversible implementation details yourself in an optional `## Decisions made for you` section of `{plan_doc}` with brief reasons, and list any "Not sure" or unconfirmed items in an optional `## Assumptions` section.

## 3. Write a concise, visual-first Plan

Write plain, scannable Markdown in `{plan_doc}` (and keep any raw `.html` mockups or `.mmd` diagrams directly in the task folder). Follow **big pictures and little words without withholding key details** — zero boilerplate, zero duplicate mirror docs:

- **Visuals first:** put changed UI mockups (`<!-- ql:artifact <name> -->` or `.html` files in the folder) and compact Mermaid diagrams (`.mmd` or fenced `mermaid`; prefer `flowchart TD` by default, `LR` only for 3–4 short nodes) right up front before prose. For `ui: true`, update the lasting model first and show Before vs. After screens. Never repeat in prose what a diagram or mockup already shows.
- **Terse, jargon-free writing:** lead with what the user gets, use concrete names, paths, numbers, and observable outcomes, and explain terms as if the reader is new here. Use short bullets or compact tables; cut filler, slogans, and repeated restatements while keeping every real constraint, edge case, and commitment.
- **Summary:** one or two plain lines on what the user gets, plus `**Size:**` and `**Trust boundary:**`.
- **Done means:** 3–6 concrete, observable verification steps (`A1`, `A2`, …) with explicit pass criteria. Mark person-only steps clearly.
- **Approach & checks:** chosen design, key trade-offs, and affected areas under `## Approach`. Name the repo's runnable test/lint/type/build commands on a `**Project checks:** \`<cmd>\`` line under `## Checks` in `agents/01-plan.md` (or under `## Approach`, never inside `## Done means`) so `check all` and `verify` can run them.
- **Another checkout:** when the change edits a second repository, add `` - **Repository:** `/absolute/path` `` under `### In scope`; only a named checkout's checks and changes count for the task.

## 4. Draft, gate, and hand off (no polling)

1. Run `qualitylayer plan draft --json`.
2. If an independent Plan review (`reviews`) or `artifact-check` helper starts, wait for it to finish before asking the person to approve, read `{reviews_dir}/plan.md` (and any artifact-check report), fold in accepted edits, record concise `Answer: Taken · …` / `Answer: Kept · …` lines, and then run `qualitylayer gate open plan --json`.
3. In `verify-only` or `autonomous` gate mode, once `gate open plan` returns `autoApproved: true`, do not wait for the person — run `qualitylayer build start` immediately to proceed into Implement.
4. Otherwise, follow the gate’s approval setting. For App review, announce the Plan and leave the terminal free. For approval in the agent, present the `chat_review` picker. **End your turn cleanly** — QualityLayer wakes your session automatically when the person approves or sends comments. Never spin in a `wait` loop.
5. Check the recorded decision with `qualitylayer next --json` when you receive a wake. If the task is ready for Implement, run `qualitylayer build start`. Respect native permission denials. Use `qualitylayer question ask` for any decision the person still needs to make. Later changes to approved scope go through `qualitylayer plan amend --by agent|user --note "<what changed, and why>"`.

If the person asks for a plain prompt instead, run `qualitylayer task handback "<reason>" --prompt "<prompt>"`.
