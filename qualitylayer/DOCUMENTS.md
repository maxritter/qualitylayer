# The three step documents

This is the internal contract for `layout: three`, the layout of every new task. A task has three steps (Plan, Implement, Verify) and two Markdown files per step: the step file `NN-step.md` for people and the agents' file `agents/NN-step.md` for agents. One schema per step says which file each section lives in (`file`). Each fact is written once, in one section of one file; QualityLayer copies nothing between files. `01-plan.md` is the task's identity file: a folder whose identity file is missing or whose `layout` is anything else is an earlier task. It cannot be continued, approved or reopened, stays in the task list marked *earlier workflow*, opens its Markdown as plain files in Files and is never rewritten. The files are portable Markdown for the person; the App adds live interaction to their marked sections. The implementation plan is `docs/plans/2026-11-11-three-step-workflow/01-plan.md`.

The canonical names and roles are in `src/core/docs/names.ts`. Section requirements and template skeletons are in `src/workflow/schemas/` (`plan.json`, `plan-bugfix.json`, `plan-adopted.json`, `implement.json`, `verify.json`, `research.json`). Do not create another file-name or section registry in a UI component or sharing route.

## The task folder

The task folder holds the three step files, their agents' files and these folders as needed:

| Path | Holds |
| --- | --- |
| `agents/` | The agents' file of each step, `agents/NN-step.md`: notes for later agents, never approved. |
| `research/` | The research helpers' reports as written, `research/r1.md` …, linked one line each from the Plan's agents' file. |
| `artifacts/` | The pages the person decides on, one per stop (`page-<stop>.html`, or the folder `page-<stop>/`), and the agent's other HTML artifacts. |
| `assets/` | Revision-named pictures linked by the human Plan. |
| `reviews/` | The other agents' reviews, verbatim: `plan.md`, `verify.md`. Only those that ran exist. |
| `records/` | Raw command output, and `pull-request-body.md`, the description the pull request is opened with. |
| `evidence/` | Pictures and recordings. |
| `original-plan.md` or `original-plan.html` | The person's own plan, kept as given, when the task started from one. |

Supporting files add no workflow step or approval. The numbered documents remain the human-readable record; implementation notes grant no authority.

## The page of a stop

Wherever the person decides, they read one HTML page the agent draws: `artifacts/page-<stop>.html`, where `<stop>` is the factory's stage id (`plan`, `root-cause`, `reproduce`, `verify`, `findings`), the step's name for a task without a factory run, or `review` for a review-only task. How to draw it is one text for every factory, `src/workflow/phases/_page.md`; `src/core/factory-runtime/stage-text.ts` adds the stop's name, what the factory's gate asks the person to review, and the parts the factory always wants on it.

The page tells the story; the step files stay the exact agreement and the exact record, and the plain documents a person reads when no page exists. The agent writes no result on the page: QualityLayer draws the rows of *How we prove it* from Done means and its own records. A missing page never holds a stop.

## Visual validation rules

The Plan (including a bug's) uses these shared rules wherever it contains visual fences:

- `wireframe-header` checks the name and surface headers; `wireframe-fragment`
  checks the allowed HTML and stable element ids. `wireframe-labels` warns
  about missing or placeholder labels.
- `panel-header` checks the name and lens headers; `panel-fragment` checks
  the allowed HTML, regions and arrows. `panel-ids` warns about duplicate
  node ids within a region, and `panel-labels` requires real node labels.
  `panel-marks` checks change marks against the matching today region.
  `panel-size` warns above eight nodes per region and refuses more than twelve.
- `fence-style-safe` refuses unsafe styles in either fence kind; `fence-size`
  refuses a body larger than 24 KB. Invalid fragments stay inert.
- Mermaid is checked by `mermaid-parses` only. What makes a good diagram is
  one line of guidance in the phase texts (`_style.md`), not a validator rule;
  QualityLayer draws every Mermaid picture in one style
  (`src/core/docs/mermaid-style.ts`).

## Sections, writers and the step page

Every file has a fixed section order, and the order is the page order: the step page draws the lead sections in file order, so the Reader, GitHub and the page tell the same story. A section is **lead**, **lead (folded)** or **detail**.

- **Lead** sections are what the person reads first. The step page renders them as rich parts, and the plain-words rules apply to them: no `path:line`.
- **Lead (folded)** sections show on the step page as a closed fold, with the full text in the Reader.
- **Detail** sections are the working sections, in the agents' files. The Reader renders them under *For agents*. They may hold code shapes, paths and commands.

There are three kinds of writer. The **agent** is the planning or build session. **QL** is QualityLayer, which writes its text between `<!-- ql:name -->` pairs. **Helpers** are fresh helpers that append a block under a named heading (`### Iteration 2`). The validator refuses a document whose marked text changed, and a block appended under the wrong heading.

### `01-plan.md` and `agents/01-plan.md`: what you approve

Frontmatter is the CLI's: `title`, `type`, `stage`, `layout: three`, and the person's settings (`profile`, `answers`, `approvals`). The Plan is the exact agreement the build and Verify work from, approved together with the page. Summary, Done means and Scope are always there; the other sections are written only when they have something to say.

| Section | File | Writer | Shows | Content |
| --- | --- | --- | --- | --- |
| Summary | people | agent | lead | What users get, in one or two lines, then the **Size:** and **Trust boundary:** lines. |
| Done means | people | agent | lead | `Runs as:` with the shared setup, then one `###` heading per point, the row the person reads under *How we prove it*, with one sentence on how it shows, opening with what will prove it (`By a test:`, `By a load test:`, `By a screenshot:` or `By you:`), and its steps in a `\| Step \| Action \| Expected \|` table. Step ids `A1`, `A2` … run across the section and are never reused (`A<n>` in every later verdict, picture and Verify row); a step that proves two points sits under the first and is named under the second (`also A2`). |
| Scope | people | agent | lead | In scope with every further checkout as a **Repository:** line, Out of scope. |
| Approach | people | agent | lead | Only when no page can be drawn: how it works and what changes, as plain text. |
| Prerequisites | people | agent | lead (folded) | The P1… table. |
| Decided with you | people | QL `decided-by-you` | lead (folded) | One line per answer and Your call. |
| Reviews | people | QL `reviews` | lead (folded) | The reviewer, its verdict and each finding with its answer, from `reviews/plan.md`. |
| Added while building | people | QL | lead (folded) | The visible amendments, with their reason. The final approval lists them. |
| Your request | agents | agent | detail | The person's words in full as a blockquote, ticket ids included. Never trimmed. |
| Read first, Constraints, Contracts, Decisions, Code to imitate, Start and test, Rejected approaches, Risks, Pitfalls, Proven before the gate | agents | agent | detail | What the build needs. *Contracts* holds what the cards build on, *Decisions* what the agent settled or assumed itself. *Risks* holds each accepted risk with the test that guards it; no page labels anything risky. |
| Questions for helpers, Findings | agents | agent | detail | The helpers' questions, and one line per finding linking `research/rN.md#n`. |
| Evidence behind the choices | agents | QL | detail | What the choices rest on. |
| Checks | agents | agent | detail | The **Project checks:** line and the commands the build and Verify run. |

A bug's Plan (`plan-bugfix.json`) holds Summary, What breaks, Why (the diagnosis, with the reproduction), Done means (a real red before the fix, its table `| Step | Action | Before the fix | After the fix |`) and Scope. Its agents' file adds *Root cause in code*, *Investigation* and *Full reproduction output*. A Plan adopted from the person's own plan (`plan-adopted.json`) is a short execution agreement: each Done means point cites the original's lines or section, or is marked added, *Left to you* names the steps that stay the person's, and the person approves it with the original's exact bytes.

The research helpers' reports (`research.json`) hold Findings, Code references, Open questions and Goal-directed findings. Plans from before the drawn page have more sections (Problem, Diagrams, Interface, Engineering decisions and others); every reader still shows them.

### `02-implement.md` and `agents/02-implement.md`: the build

No frontmatter in either file. QualityLayer creates both when Implement starts. The build session cuts the approved Plan into slices and task cards and builds them without a stop. The cards are the build's own: a card that needs another file is edited, never amended; only a change to the Plan is an amendment. The build never asks the person; the one thing that reaches them is a need only they can set, while the build goes on.

| Section | File | Writer | Shows | Content |
| --- | --- | --- | --- | --- |
| Summary | people | QL `summary` | lead | Slices done and running, start time, time so far. |
| Slices | people | QL `slices` | lead | Each slice's state and its tasks. The App lists them as the build's steps. |
| Decided while building | people | QL `decisions` | lead (folded) | One line per Plan amendment or build-order call, written once; a later amendment of the same cards stands for the earlier ones, which group under it. |
| Known limits | people | QL `limits` | lead (folded) | One line per open limit from `qualitylayer limit add`; one outside the task is also a follow-up with its owner, under Notes. |
| Program design | people | agent | lead (folded) | Signatures, data shapes, call trees and dependency seams. |
| Task cards | agents | agent | detail | `### Slice N: <takeaway>` with its task boxes `- [ ] T1 <title>`, its file tree and **Validation:**, then one `#### T1` card per box: objective, files, notes, test first, done when. Parsed by `core/docs/outline.ts`. |
| Proof order | agents | agent | detail | One line per step of the Plan's Done means, `A3 · after slice 2`: the slice after which the step can first run. Read leniently. |
| Modules | agents | agent | detail | Concept, where it lives, what it reuses. |
| Resume | agents | agent | detail | Each slice's state, the next card, the failing test. |
| Environment | agents | agent | detail | Ports, fixtures and quirks. |
| Tried and dropped | agents | agent | detail | What was tried, and why it was dropped. |
| Notes | agents | agent and helpers | detail | One line per decision (`- T3 (tactical\|amended\|agreed\|judged): …`), and each Plan amendment's full text as a `###` block. Parsed by `core/docs/build-log.ts`. |
| For Verify | agents | agent | detail | What to open, in which state. |
| Checks | agents | QL (`qualitylayer check`) | detail | Every recorded command with its result and revision. |

### `03-verify.md` and `agents/03-verify.md`: what was checked, and your review

No frontmatter. QualityLayer creates both when Verify starts. Verify is one stage with a mode read from the record (checking, fixing, asked, yours, rechecking); its exit is the final approval, the second one. The person reads the result page. The people's file is the same as a plain document, and the pull request's text when there is no page (`describeChange()` in `src/core/ship/pr-body.ts`), with no pictures.

| Section | File | Writer | Shows | Content |
| --- | --- | --- | --- | --- |
| Why | people | agent | lead | Only when no page can be drawn: one sentence on the request, then a release-note line for each change users see. |
| What changed | people | QL `page` | lead | Added once the result page is drawn: the page's own words, without its title and its proof, kept current with it. |
| Code | people | QL `code` | lead | The points that pass, the checks that are open, the commits and the security counts, for the pull request. |
| Done means | people | QL `acceptance` | lead | One line per point as it ran; the steps are read from the Plan. |
| Checks | people | QL `stages` | lead (folded) | The four check stages as they ended. |
| Changed from the Plan | people | QL | lead (folded) | The Plan's amendments, when there are any. |
| Ship | people | QL `ship` | lead | Branch, pull request and approval. |
| For the fix round | agents | QL `fix-round` | detail | What the fix round needs. |
| Done means, checked | agents | QL `proof` | detail | Each point with its verdict and evidence. |
| Findings, Commands, Second opinion, Fix rounds | agents | QL | detail | The findings with their answers, the project check commands, the second opinion from `reviews/verify.md`, and per round what was fixed. |
| Security | agents | helpers | detail | The security review's blocks. |
| Verification | agents | helpers | detail | One `Iteration N` block per independent review: what did not pass, and `Passed: N`. Every verdict stays in `qualitylayer verdict`'s records. Parsed by `core/docs/build-log.ts`. |
| Ship steps, Fixes during your review, Follow-ups, Lessons to save, Drafts to delete | agents | agent | detail | What the agents ship and follow up from. |

The pull request's later life is runtime state kept beside the task, not text in this file: its checks, its unresolved threads and whether it was merged or closed. A shipped task stays open until its pull request is merged.

## Names and roles

`src/core/docs/names.ts` maps each role to its file: plan `01-plan.md`, implement `02-implement.md`, verify `03-verify.md`; the agents' files are `agents/NN-step.md` beside them, the helpers' reports `research/rN.md` and the reviews `reviews/plan.md` and `reviews/verify.md`. The three step files remain the main commentable record. Served texts use the placeholders `{plan_doc}`, `{implement_doc}`, `{verify_doc}`, `{research_dir}`, `{records_dir}` and `{reviews_dir}`.

## Managed-section syntax

Each opening and closing comment occupies its own line. The close names the section, without its arguments:

```markdown
<!-- ql:decide d1 -->
<!-- /ql:decide -->
```

QualityLayer fills the space between them with readable Markdown. The agent creates empty pairs; it never writes or repairs the generated body by hand. A marker key combines its name and arguments, such as `decide d1`, `artifact task-page` or `checkpoint 12`. Keep these identities stable when changing prose so comments and answers retain their target.

Allowed names and arguments are defined once in `src/core/docs/markers.ts`. The parser must distinguish real sections from literal examples in fenced code, and report unknown, nested, unmatched or malformed markers. Do not silently turn broken structure into a successful document. The schemas limit where each section belongs.

A fence closes only with the same delimiter and at least the opening length, followed by whitespace alone. Shorter backtick fences and mixed tilde/backtick examples remain code inside a longer example. The marker parser and the plain reader share this rule; hiding control comments retains line positions and never removes the literal example.

## State, refresh and preservation

`src/core/pages/state.ts` reads canonical task state, answers, logs, checks and attestations. `render.ts` turns it into plain Markdown, one module per document. `refresh.ts` updates the documents and `record.ts` tracks the content QualityLayer owns.

- A refresh changes only a previously generated or empty managed body, or a whole Implement or Verify file QualityLayer still owns.
- Human or agent edits inside generated content are preserved and reported by validation. They are not overwritten to make a check green.
- Files are written only when their bytes change. A live status update must not repeatedly rewrite unchanged prose.
- The Plan approval binds `01-plan.md` with marker text taken out (`withoutMarkerText`), recorded answers and artifact dependencies. Plans also bind the bytes of their fallback pictures; exporting identical bytes changes no approval. Changes to the problem or agreed scope still require the person's actual authorization.
- The Verify forecast is runtime state beside the gate (`forecast.json`), not text in a file.
- Stable Done means and decision identifiers must survive amendments. An explicitly withdrawn promise must be clearly distinguished from an unmet active promise.

## Local App mapping

Named `wireframe` fences draw bounded changes to existing screens in a
document; a drawn page brings its own drawings. Headers are `name:`, `surface:` (browser, desktop, phone,
popover or panel), optional `title:` and `state:`, then a blank line and
safe HTML. Stable element `id` values keep pins attached to their controls.
A new screen or interaction uses an artifact page.

Named `panel` fences show layers, comparisons, matrices and grouped regions.
Headers are `name:`, `lens:` and optional `title:`, then a blank line and
safe HTML. Regions use `data-role`, nodes use stable `data-id` values, and
node classes `new`, `changed`, `removed` and `risk` supply the shared legend.
Ordered messages stay in Mermaid. Both fence kinds reject scripts, external
resources and executable links; unsupported HTML is reported by validation.
Comment pins identify `el:<name>#<id>` or `el:<name>#<region>/<data-id>`.

The server serves each document split into sections with their lead or detail flag, so the plain document at a stop and the Reader are two renderings of one response. `src/core/pages/detail.ts` produces the section list, parsed markers, ordered text and marker blocks, problems and ownership flags. `src/ui/step-page/document.ts` is the UI adapter; `segments.ts` preserves document order. Reuse this boundary instead of discovering filenames, headings or state again in individual screens.

- **Stop:** the drawn page with the rows of proof under it, or without a page the lead sections as a plain document. The live cards (a question, a Your call, the start card, a need) stand above either.
- **Reader:** the whole file in file order, with an *On this page* outline in which the detail sections are dimmed and tagged. It opens from the Files tab, the phone's step tab and every "Read the …" link.
- **Files tab:** Documents (the three step files, their agents' files and their states), a collapsed group for Plan context and pictures when present, Artifacts, Reviews (only those that ran) and Records (`records/`, `research/` and `evidence/`).

The App draws a live component at a managed section and ordinary Markdown around it. The plain reader retains readable fallback content while hiding real control comments. Literal fenced examples remain literal. Sanitize Markdown and keep executable HTML in sandboxed local artifacts.

A document's historical answer or approval fallback is evidence, not a second active approval control. Document headers own the file chip and reading controls. Comment anchors use stable identities, headings and passage content. Rendering changes must preserve selection, outline jumps, Comments and Files return paths and exact document context.

## Runs and public copies

Agent runs do not add a task document. Their owner-only runtime files live in the QualityLayer home under `runs/<run>/`, independently of the task folder. Output, replay, launch settings, process records and logs are not document content and never enter a public task copy. A managed run binds only when its agent enters the task through the CLI; an unbound New task window is not evidence that a task exists. Screenshots use synthetic terminal data.

The normal prose publication filter removes frontmatter, HTML, fenced and indented code, and inline code. Mermaid diagrams and wireframe or panel fences that pass the shared fragment validator are visual exceptions; invalid fences are dropped whole. Records, arbitrary local files, logs, command output and terminal output remain excluded. A validated raster Plan still is an explicit visual exception. Task artifacts are admitted only through a bounded allowlist the person chooses; their artboards render as inert previews with scripts and navigation disabled, which does not admit arbitrary HTML through the prose filter or expose the local interactive session. Keep surrounding explanations meaningful rather than promising identical local and remote rendering.

No renderer or publication route may broaden that boundary as a styling fix. Do not infer a person's approval from a file, a finished build counter or a successful publish.

## Efficient processing

Parse each document's structure once for markers, blocks and diagnostics, and reuse the same result. Share canonical state within one refresh. Avoid adding a second whole-document parser to another UI layer. Any cache must invalidate on actual file edits, document existence, current answers and decisions and supported layout; it must never preserve stale proof or scope.

Before changing this contract, inspect the large real task and exercise complete, local and shared reading, invalid markers, generated ownership and unchanged refresh behavior. Useful checks live in `tests/core/markers.test.ts`, `tests/core/pages-publication.test.ts`, the document-workspace and reader tests, and the publication tests. Prefer regressions for an actual failure over assertions that only repeat a table.

## Release evaluator boundary

Phase evals select task evidence with `target` in `tests/evals/*.json`. `tests/release/eval-documents.ts` resolves document roles with `NAMES`, build and verification records with `LOGS`, and artifacts with the canonical artifact directory. Unsupported metadata, missing evidence and missing required headings fail clearly. Literal repository files, runtime shipment facts and commands keep their existing targets and isolated command environment.

An eval names a role, heading or pattern for each document it reads. A negative section assertion also requires that section to exist. An intentional absence uses `count: 0` without content assertions. Shipment state still comes from the actual runtime `ship.json`. Passing fixtures establishes the target boundary, not real-agent phase qualification; release qualification must run the current candidate separately.
