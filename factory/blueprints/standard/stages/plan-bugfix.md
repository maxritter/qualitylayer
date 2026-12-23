# Plan: agree what to build, visually, before writing code

Plan is step 1 of 3. Understand the codebase, settle only what the person must decide, show changed screens and flows visually, and get one approval on `{plan_doc}` before code.

**Done when** every person-only choice is answered, `{plan_doc}` clearly states what gets built and how it is verified, and the Plan gate is open.

## 1. Understand the request (scaled to size)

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

## A bug's Plan

For a bug, you diagnose directly in this checkout (no research helpers). Everything above applies; these sections replace the feature list.

**Reproduce before theorising.** Run the reproduction and read its full output (warnings and earlier log lines often name the cause). Never diagnose a bug you have not seen; ask for missing conditions if it will not reproduce. On an environment block, try one workaround, then ask the person with the exact command. Run CI failures locally first (a local pass is itself a finding). Lock in a fast, deterministic reproducer (pinned clock/seed, minimal input).

**Trace to the root cause** backwards from the symptom to a `file:line` and why that code produces it (high confidence = traced end to end; medium = strong evidence; low = gather more evidence, never guess a fix). Log boundaries once across layers, check `git log -S "<token>"`, and compare against a working example. Rank 2–3 falsifiable hypotheses with what would kill each; remove temporary diagnostics when done. If nothing is broken, say so in one line and run `qualitylayer task set type=feature`.

`{plan_doc}` for a bug:
- **Summary**: bug, cause and fix in 2 to 4 one-line bullets, plus `**Size:**` and `**Trust boundary:**`.
- **What breaks**: `| | |` table with **When**, **Today**, **Expected**, and **Must keep working** (named tests/flows, never "existing tests").
- **Why**: exact repro command + telling output lines, plain-word root cause, and one compact diagram with a `### <Title>` showing where the bad value goes.
- **Done means**: symptom gone + must-keep-working points, using `| Step | Action | Before the fix | After the fix |` (self-contained fixtures; every bug step fails before the fix).
- **Scope** (`### In scope` / `### Out of scope`), **Approach** (minimal root-cause fix in 2 sentences + rejected option), then non-empty folds.

`agents/{plan_doc}` adds **Root cause in code** (`file:line`, confidence, current code — no `diff`), **Investigation** (hypotheses + boundary/cancellation/concurrency checks), and **Full reproduction output**. Ask only what is hard to reverse or changes scope.

# Asking the person

Clear everything needing the person before approval: ask it, or settle reversible/code-answered choices under *Decisions made for you*. Always ask when a new feature runs and whether its result binds anyone. Risks are asked or settled, then accepted; visual/wording judgements happen when approving what shows them.

Ask with `qualitylayer question ask --batch --file <path>` (or `--batch '<json>'`). `task start` already applies the person's configured surface (`answers`/`approvals`) from Settings—never override it with `task set answers=` or `approvals=` unless the person explicitly asks to switch surfaces. Batch independent choices, highest-unblock first, and keep working on unblocked tasks. Example: `qualitylayer question ask --batch '{"id":"b1","title":"Scope","ahead":"Then draft the Plan","questions":[{"id":"q1","question":"...","choices":[{"label":"..."},{"label":"..."}],"recommended":0,"points":[],"grade":1,"why":"..."}]}'`.

| Field | Holds |
| --- | --- |
| batch | `id`, `title`, `"ahead"` (one line on what remains), `questions` |
| question | stable `id` (`q<n>`), short `"question"`, 2–6 `choices`, `recommended` (index, or array with `"multi": true`), `points` (Done means numbers, or `[]` before written), `grade` |
| grade 1 | local/reversible: one-sentence `"why"` |
| grade 2 | single-area trade-off: 2–3 `"facts"` per choice |
| grade 3 | cross-area, trust boundary, interface or costly: on each choice (not the question), add grounded `"evidence": [{"label": "<file:line or passage>"}]` (saved to *Evidence behind the choices* in agents' file) and a compact Mermaid `"diagram"` (top to bottom by default; left to right only for 3–4 short nodes) where helpful; write `"facts"` on each choice as weighable consequences |
| screen | any grade involving visual layout: set `"artifact": "artifacts/<name>.html"` (or `<page>.html#<section>`) on the question or each choice so the card renders it inline; sketch layout options first as wireframes (`qualitylayer artifact new <name> --wire`) |

- **Mode & `your_turn`:** say `your_turn` verbatim once per batch when returned. In agent mode, ask `chat_questions` in the native picker (or numbered choices and end turn), recording exact words via the returned command; never answer for the person.
- **Take each answer once:** on a hook notice, run its `qualitylayer question poll` command; apply `answered_meanwhile` and `changed_answers` to linked points, then `question reply <id> --text "<what changed>" --answer-at <receipt.saved>`. Rewrite downstream Plan passages affected by changed answers without re-asking.
- **Not sure** takes your recommendation (`Not known · assumed <recommendation>` in *Decided with you*, listed under *Assumptions*).
- **Tell me more:** `qualitylayer question more <id> --file <json>` with `"found": {"text", "evidence"}`, `grade + 1`, keeping choice order and recommendation.

# Pictures

Draw only when a reader learns more from a picture than from a paragraph or a table, and draw what you
read in the code, never from names alone.

- Give each diagram or artifact its own descriptive heading, such as `### When an order lookup is allowed`.
  A short caption can point out what matters in that view.
- Prefer compact diagrams (`flowchart TD` by default for vertical reading; `LR` only for 3–4 very short nodes). Show decisions and label their outcomes.
  Use an overview and a detail when they answer different questions.
- Trace a single interaction with a sequence diagram, a lifecycle with `stateDiagram-v2`, and stored
  relationships with `erDiagram`. Use a table for comparisons and an artifact for a screen.
- Mark the one or two parts the reader must notice with `:::focal` (no space before `:::`, e.g. `node["Label"]:::focal`); a before-and-after picture marks
  `:::new`, `:::changed` and `:::removed`. A second line after `<br/>` is a detail, drawn quieter.
- Set no colours or styles: QualityLayer draws every picture in one style, light and dark. `end`, `style`,
  `class` and `default` cannot be node ids.
