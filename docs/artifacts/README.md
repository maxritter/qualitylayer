# Artifact references

`qualitylayer/PRODUCT.md` and `qualitylayer/DESIGN.md` hold the current product,
App and website direction. This folder holds current artifact guides and local
project prototypes. Task-specific artifacts and notes stay with their task in
`docs/plans/<task>/`. Remove implemented notes from model sources and use Git
for their history. Keep unbuilt proposals indexed in `docs/plans/proposals/`.

The App's Artifacts library reads the lasting registrations in
`.qualitylayer/artifacts/`. The current source locations are:

| Artifact | Executable source |
| --- | --- |
| App Model | `qualitylayer/artifacts/app/app-model/` |
| Workflow | `qualitylayer/artifacts/app/workflow/` |
| Website | `qualitylayer/artifacts/site/website-model/current/` |
| Backend | `qualitylayer/artifacts/collaboration-data-model/` |

Those source paths are live dependencies of the viewer and checks, and the App
and Website models are being edited during the current qualification. Keep
their registrations and sources together when moving them. Those directories
hold executable model code, assets and checks.

The four lasting artifacts are App Model, Backend, Website and Workflow.
Documentation belongs to Website: its canonical sources and generated guides stay
in `qualitylayer/artifacts/site/website-model/docs/`; the Website exporter makes
top-level `docs--*.html` pages in `current/` with local links. Removing the redundant
Docs registration does not delete that directory, its assets or its guide content.

Open the App Model in QualityLayer Artifacts. For a browser preview, run
`bun run dev:models` (or `bun artifacts/app/serve.ts`) from `qualitylayer/`, then open
`http://127.0.0.1:8766/app-model/index.html`. Workflow (the drawn page of a stop, the list while agents work, the Code side, the header after the approval, every factory, and which file holds what; `model.json`
and `coverage.json` are checked by `bun run check:models`) is at
`http://127.0.0.1:8766/workflow/index.html`. The Website (`/website/<page>.html`), the docs
(`/docs/<page>.html`) and the backend model (`/collaboration-data-model/<page>.html`)
are served the same way: a reviewer whose browser refuses `file://` pages reads
them here. Every route packs the registered local
source with QualityLayer's React runtime and content policy. Model checks live in
`qualitylayer/artifacts/app/check/`; current App/browser testing is described in
`qualitylayer/TESTING.md`. A prototype render does not prove an installed App.

- [Demo story](demo-story.md): illustrative content shared by the App Model and source demo.
- [Step pages](step-pages.md): the band rules the step-page code still cites, written for the seven steps (18 October 2026). The three-step workflow (`docs/plans/2026-11-11-three-step-workflow`) and the Workflow model supersede its step list and file order.
- [Workflow benchmark](workflow-bench.md) and [results](workflow-bench-log.md): the method and recorded comparisons for requested workflow measurements.

New project artifacts created by the CLI use this folder. They stay local by
default; registered lasting artifacts have their own `.qualitylayer/artifacts/`
entries. Older standalone HTML pages are historical drafts unless the current
registration or task names them.
