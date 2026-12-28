# Plan: agree what to build before writing code

Plan is step 1 of 3. Understand the codebase, settle with the person only what they must decide, write the exact agreement, draw the page they decide on, and get one approval before code.

**Done when** every person-only choice is answered, `{plan_doc}` says what gets built and how each result is proven, the page presents it, and the Plan gate is open.

## 1. Understand the request (scaled to size)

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

## A bug's Plan

For a bug, you diagnose directly in this checkout (no research helpers). Everything above applies; the agreement has these sections.

**Reproduce before theorising.** Run the reproduction and read its full output (warnings and earlier log lines often name the cause). Never diagnose a bug you have not seen; ask for missing conditions if it will not reproduce. On an environment block, try one workaround, then ask the person with the exact command. Run CI failures locally first (a local pass is itself a finding). Lock in a fast, deterministic reproducer (pinned clock/seed, minimal input).

**Trace to the root cause** backwards from the symptom to a `file:line` and why that code produces it (high confidence = traced end to end; medium = strong evidence; low = gather more evidence, never guess a fix). Log boundaries once across layers, check `git log -S "<token>"`, and compare against a working example. Rank 2–3 falsifiable hypotheses with what would kill each; remove temporary diagnostics when done. If nothing is broken, say so in one line and run `qualitylayer task set type=feature`.

- **Summary**: bug, cause and fix in 2 to 4 one-line bullets, plus `**Size:**` and `**Trust boundary:**`.
- **What breaks**: `| | |` table with **When**, **Today**, **Expected**, and **Must keep working** (named tests/flows, never "existing tests").
- **Why**: the exact repro command with its telling output lines, and the root cause in plain words.
- **Done means**: symptom gone + must-keep-working points, using `| Step | Action | Before the fix | After the fix |` (self-contained fixtures; every bug step fails before the fix).
- **Scope** (`### In scope` / `### Out of scope`): the smallest fix at the cause.

**On the page,** the wrong result stands beside the right one, on the case that fails, and the page follows the bad value to the place where it goes wrong, with the fix marked there: a few lines of code, a small table or a diagram, whichever makes it plain.

`agents/{plan_doc}` adds **Root cause in code** (`file:line`, confidence, current code, no `diff`), **Investigation** (hypotheses, the option you rejected, boundary/cancellation/concurrency checks), and **Full reproduction output**. Ask only what is hard to reverse or changes scope.

# Asking the person

Clear everything needing the person before approval. Always ask when a new feature runs and whether its result binds anyone. Risks are asked or settled, then accepted; visual/wording judgements happen when approving the page that shows them.

Ask with `qualitylayer question ask --batch --file <path>` (or `--batch '<json>'`). `task start` already applies the person's configured surface (`answers`/`approvals`) from Settings—never override it with `task set answers=` or `approvals=` unless the person explicitly asks to switch surfaces. Batch independent choices, highest-unblock first, and keep working on unblocked tasks. Example: `qualitylayer question ask --batch '{"id":"b1","title":"Scope","ahead":"Then draft the Plan","questions":[{"id":"q1","question":"...","choices":[{"label":"..."},{"label":"..."}],"recommended":0,"points":[],"grade":1,"why":"..."}]}'`.

| Field | Holds |
| --- | --- |
| batch | `id`, `title`, `"ahead"` (one line on what remains), `questions` |
| question | stable `id` (`q<n>`), short `"question"`, 2–6 `choices`, `recommended` (index, or array with `"multi": true`), `points` (Done means numbers, or `[]` before written), `grade` |
| grade 1 | local/reversible: one-sentence `"why"` |
| grade 2 | single-area trade-off: 2–3 `"facts"` per choice |
| grade 3 | cross-area, trust boundary, interface or costly: on each choice (not the question), add grounded `"evidence": [{"label": "<file:line or passage>"}]` (saved to *Evidence behind the choices* in agents' file) and a compact Mermaid `"diagram"` (top to bottom by default; left to right only for 3–4 short nodes; `:::focal` marks the part to notice; set no colours) where helpful; write `"facts"` on each choice as weighable consequences |
| screen | any grade involving visual layout: set `"artifact": "artifacts/<name>.html"` (or `<page>.html#<section>`) on the question or each choice so the card renders it inline; sketch layout options first as wireframes (`qualitylayer artifact new <name> --wire`) |

- **Mode & `your_turn`:** say `your_turn` verbatim once per batch when returned. In agent mode, ask `chat_questions` in the native picker (or numbered choices and end turn), recording exact words via the returned command; never answer for the person.
- **Take each answer once:** on a hook notice, run its `qualitylayer question poll` command; apply `answered_meanwhile` and `changed_answers` to linked points, then `question reply <id> --text "<what changed>" --answer-at <receipt.saved>`. Rewrite downstream Plan passages affected by changed answers without re-asking.
- **Not sure** takes your recommendation (`Not known · assumed <recommendation>` in *Decided with you*).
- **Tell me more:** `qualitylayer question more <id> --file <json>` with `"found": {"text", "evidence"}`, `grade + 1`, keeping choice order and recommendation.
