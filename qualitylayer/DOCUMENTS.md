# A task's documents

This is the internal contract for the documents of a task. A task has one folder, `docs/plans/<slug>/`, and three Markdown files the person can read:

| File | Who writes it | What it holds |
| --- | --- | --- |
| `01-plan.md` | the agent, except the two marked sections | The agreement: Summary, Done means (numbered sentences somebody can check), Out, Decisions, then Decided with you, Reviews and Checks (the trust boundary and the project checks the approval covers). Its front matter is the task's identity. |
| `02-implement.md` | QualityLayer, from its records (`src/core/stop/step-files.ts`) | What was done, as `qualitylayer progress` said it, and the changed files. |
| `03-verify.md` | QualityLayer, from its records | Why, what changed (the words of the result page), each point of Done means with what proved it or why it is open, and the checks. |

The names are in `src/core/docs/names.ts`, the skeleton of a new Plan in `src/core/docs/plan-file.ts`. There is no schema: a Plan needs at least one point under Done means, nothing else. QualityLayer never writes over a `02` or `03` file that does not carry its own marker line.

Beside them, as needed:

| Path | Holds |
| --- | --- |
| `artifacts/` | The pages the person decides on, one per stop (`page-<stop>.html`, or the folder `page-<stop>/`), and the agent's other HTML artifacts. |
| `assets/` | Revision-named pictures linked by the Plan. |
| `reviews/` | The other agents' reviews, verbatim. |
| `records/` | Command output, the reviewers' answers, and `pull-request-body.md`, the description the pull request is opened with. |
| `evidence/` | Pictures and recordings. |
| `original-plan.md` or `original-plan.html` | The person's own plan, kept as given, when the task started from one. |

A folder without a readable `01-plan.md` front matter is an earlier task. It stays in the list, opens as plain files and is never rewritten. Tasks of version 16.0 also have `agents/NN-step.md`; the readers for them are marked `Until version 17`.

## The page of a stop

Where there is something to see or explain, the agent draws one HTML page for the stop, `artifacts/page-<stop>.html`; `<stop>` is the factory's stage id, the step's name for a task without a factory run, or `review`. What it is for stands in `src/workflow/phases/task.md`; a factory's own words come from `src/core/factory-runtime/stage-text.ts`. A page nobody drew holds nothing: the person reads the document (`src/core/stop/fallback.ts`). The agent writes no result on a page: QualityLayer draws the rows of proof from its own records.

## What an approval covers

The Plan's approval binds `01-plan.md` without the text between markers, the recorded answers, and every artifact and picture it shows. The agent may amend what it decided itself (`qualitylayer plan amend`); Done means, what stays out, the repositories and the person's own decisions change only with their words. An approval given under 16.0 also covers `agents/01-plan.md` (`src/core/gate/revision.ts`).

## Markers

QualityLayer writes *Decided with you* and *Reviews* between two comments, each on its own line:

```markdown
<!-- ql:reviews -->
<!-- /ql:reviews -->
```

`<!-- ql:artifact <name> -->` shows an artifact at its place. The parser (`src/core/docs/markers.ts`) skips fenced code; a fence closes only with the same delimiter and at least the opening length. A refresh changes only text QualityLayer wrote, and writes a file only when its bytes change.

## Visual validation rules

A task document uses these shared rules wherever it contains visual fences:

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
- QualityLayer draws every Mermaid picture in one style
  (`src/core/docs/mermaid-style.ts`).

## Runs and public copies

Agent runs do not add a task document. Their owner-only runtime files live in the QualityLayer home under `runs/<run>/`, independently of the task folder. Output, replay, launch settings, process records and logs are not document content and never enter a public task copy. A managed run binds only when its agent enters the task through the CLI; an unbound New task window is not evidence that a task exists. Screenshots use synthetic terminal data.

The normal prose publication filter removes frontmatter, HTML, fenced and indented code, and inline code. Mermaid diagrams and wireframe or panel fences that pass the shared fragment validator are visual exceptions; invalid fences are dropped whole. Records, arbitrary local files, logs, command output and terminal output remain excluded. A validated raster Plan still is an explicit visual exception. Task artifacts are admitted only through a bounded allowlist the person chooses; their artboards render as inert previews with scripts and navigation disabled, which does not admit arbitrary HTML through the prose filter or expose the local interactive session. Keep surrounding explanations meaningful rather than promising identical local and remote rendering.

No renderer or publication route may broaden that boundary as a styling fix. Do not infer a person's approval from a file, a finished build counter or a successful publish.
