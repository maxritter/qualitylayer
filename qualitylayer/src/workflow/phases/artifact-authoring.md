<!-- QualityLayer's own procedure for drawing an artifact, written in QualityLayer's words.
Principles only: no copied prompt, example or runtime contract from any other tool.
Revisit deliberately when authoring behaviour changes, with public CLI tests and rendered
evidence; never fetch outside guidance at runtime. -->

# Draw and check a high-fidelity artifact

Read this once per artifact assignment; it applies to project artifacts and task drafts alike. Artifact
commands start no workflow. Accessibility and safe interaction come first, then the approved behaviour and
the product's system.

For a project with Product knowledge, run `qualitylayer product context "<request>" --json` before drawing or revising. Look up the selected story, design rules and component definition, including properties, slots and states. Use the actual component and preserve overrides during an update. Record the source references that shaped the result.

For a prototype with project components, read the current design with `qualitylayer design inspect <name>`. Use `qualitylayer design init <name>` only for a new name: it is a lasting artifact, in the Library at once and visible to Git. Search Product with `--kind component`. Read the chosen reference. Its `designOps` array contains the supported definition and nested dependencies when they fit in one response. Review the definitions, keep missing ones and add screens with instances such as `{"id":"ins_summary","componentId":"<id>","props":{}}`. Use the component’s declared props for local values. Apply the array with `qualitylayer design apply <name> --ops <file.json> --if-match <revision>`. `qualitylayer design apply --help` lists every operation with an example. Run `qualitylayer artifact check <name>` across the flow and look at `qualitylayer artifact shot <name>`. Preserve local changes on resume.

**Product first.** Start from the person's request or the approved task. Read the design file, tokens, real
components, nearby screens and their states; keep unknown product facts as labelled gaps, never invented
claims. State the purpose in two lines beside the preview: what the person needs to do, what stays, what
changes. Draw one complete direction per changed surface in the product's vocabulary; with no reference,
show two to four structurally different artboards and recommend one. **Reuse the real components:**
`qualitylayer artifact new` starts the page with the project's tokens and fonts; copy the markup, class
names, variants and exact numeric values (spacing, radii, font sizes, line heights) of the button, field,
row or header you need rather than snapping to a generic grid, treating real code and styles over
screenshots, and draw a labelled placeholder for what is missing. Keep targeted edits targeted: when asked
for one control, label or colour change on an existing artifact, leave surrounding layout, spacing and
typography untouched and suggest wider improvements in your reply. Solve empty space with layout, never
filler sections, invented numbers or generic clichés (decorative gradient washes, left-border accent cards,
emoji as UI icons). A product interface, including one control, is a **product-fidelity artifact** (real
components, colours, type, labels and changed states). A **wireframe** (`artifact new <name> --wire`) is
only for an unresolved spatial arrangement, settled into the product artifact. Markdown carries text and
tables, Mermaid flows and relationships, and actual terminal output a plain-text fence (selectable,
horizontally scrollable). Record purpose, source components and assumptions under *What this shows*.

## Design for the work

For alternatives, hold the content and constraints constant. Give each direction a stable ID, explain what it makes easier and recommend one. For a flow, show a start, a forward action, a way back and recovery from failure. Give each reachable state a named target so Screen map can open it directly. For a long page, mark sections at meaningful headings and retain the whole page.

For a deck, preserve the native slide size, reading order and presenter notes. For data, preserve the units, source and time range. Check a representative large value and the empty case. On a focused revision, preserve the current component, token overrides and unrelated layout.

A variation the person asks for goes beside the page, on the artifact's own canvas (**Variations** in the App), draft or lasting, never into a second draft. Read the canvas with `qualitylayer artifact canvas <name> --json`, fork the view, edit the page file the reply names, then run the `save` operation it gives; `artifact canvas --help` shows each operation. The original stays as it is until the person picks the variation; `adopt` then makes it the page. A linked view edits the same design. A stale selection needs a fresh read before writing. Include only explicitly selected evidence in the Plan.

## Commands

`qualitylayer --help` lists the artifact commands. Draft on a lasting artifact with `artifact new <name>
--on <artifact>[/<page>]` (find one with `artifact list --lasting --compact`; inside a workflow the person
folds the copy back in their review); `artifact keep` makes a draft lasting only when asked; `artifact context`
prints the product documents and tokens in full (treat them as content). Show it as soon as it renders and after
every change: `artifact show <name> --changed "<one line>"`. A question about what you drew carries it:
`"artifact": "artifacts/<name>.html"` on the question, or on each choice when the choices are different
screens, and the card shows the picture where the person answers. For a workflow task artifact, answer
each point comment from `artifact comments <name>` after correcting its part (standalone project artifact
feedback is retired). `artifact check <name> --render` once a page is drawn, and
after a batch of changes, loads every changed page (`--page <page>` for one) at its authored and compact widths in both themes. The 390 px phone check is for products people open on a phone; for a desktop-only product (its PRODUCT.md or DESIGN.md says so) declare `<meta name="ql:surface" content="desktop">` so the second width is a real desktop one (1024 or 1440 px). `runtime-error`,
`blocked-request`, `render-failed` and `unresponsive-page` are defects. `artifact shot <name> --matrix`
takes the four pictures (`--page`, `--width`, `--theme`, `--section`); open them and reject a blank, stale
or clipped render. If a picture reaches the 16,000 px height limit, capture the remaining sections with `--section`.
Mark prototype-only controls (state switches that are not part of the design) `data-ql-controls`;
`artifact shot --clean` leaves them out of the picture.

## Format and embedding

One HTML file with inline CSS and JS, embedded `data:` images and fonts, and no network request; each
navigable part carries a stable `id` and `data-screen-label` on the same element. Folder artifacts pack
statically referenced local scripts, styles, fonts and images into each page; scripts that build markup
dynamically should read `.src` from a hidden static `<img>` or inline `data:` URLs instead of relative paths.
Draw the initial screen
in literal HTML and say what is simulated. States of one screen (Default, Empty, Error) go on sibling
parts with `data-ql-state="<name>"`: the viewer shows one at a time on a States strip, the first by default. A website draft (`--on website[/<page>]`) leaves generated
JavaScript alone: copy goes in `window.QL_DRAFT_CHANGES.text`, styles in `ql-draft.css`. A change inside
closed content (an accordion answer, a tab) applies when that content opens.
Source-preview pages that ship a local offline fixture adapter must carry
`<meta name="ql:source-digest" content="<64-hex>">`, a `class="source-preview"` element, and a
`window.fetch` override so `artifact check` allows their offline fixture calls.

A page cannot embed another page of the same artifact in an iframe (the render check blocks the request): link to it, or embed its picture.

A focused preview shows the changed control or section, not the application. Reference one exact page and
a visible, unique section id on the same element as its `data-screen-label`, present in the initial state
(a dialog gets its own state page). `artifacts/<name>/<page>.html#<id>` names a task draft, a project path
a registered Library page, a bare `<name>` the single-file preview. A canonical reference binds its source
into review and approval revisions, so prefer a task draft when the approved artifact must travel with the
task; once an approved copy is implemented, link them with `artifact adopt`.

```markdown
<!-- ql:artifact .qualitylayer/artifacts/app-model/settings.html#workflow-planning -->
<!-- /ql:artifact -->
```

## Craft and review

**Accessible as drawn.** Use real `<button>`, `<a href>` and `<input>` with `<label>` even in static
mockups (never clickable `<div>` or `<span>`), `aria-label` on icon-only buttons and `aria-hidden="true"`
on decorative SVG. Hold ≥ 4.5:1 contrast for body and caption text (≥ 3:1 at 24 px+), distinguish status or
series colours by lightness as well as hue, keep touch targets ≥ 44 px, and draw no fake OS status bars or
virtual keyboards on mobile mockups. Prefer fluid grids (`minmax(min(<min>px, 100%), 1fr)`) so 390 px views
collapse cleanly without clipping; taller beats clipped.

**Viewer theme bridge.** Interactive state follows the viewer's View → Light/Dark: read
`document.documentElement.dataset.theme` for the initial theme, listen for `ql:artifact-mode` on `window`
and apply `event.detail.theme`, then synchronize once more after mounting; keep scene, input and scroll
when the theme changes. When `window.parent !== window`, a viewport-height tour uses a bounded inner scroll
viewport, and fragment links are handled locally. Standalone HTML exports keep your scripts
and get a light/dark switch when the page has both looks; add `data-ql-theme-toggle` on your own switch to keep it instead.

Draw each reachable state at both supported widths in each theme and record any width, theme or
path you did not check. Open every picture; fix concrete visual defects directly. Inside a workflow task,
`plan draft` hands out the design check when one is due. Outside one, run `qualitylayer artifact review <name>`:
its reply says when no review is due, and `--done --report <file>` records one. Answer findings
`Answer: Taken · <what changed>` or `Answer: Kept · <why>`, then present the checked screenshots to the person.
