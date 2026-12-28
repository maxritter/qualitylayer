# Approved compact export card

> **Amended 26 December 2026 (Max):** the button reads **Share** and its card has two sides, Link and File. File is what this contract describes. A link is the one upload there is, made only when the person creates it: `../app-model/share-and-open-contract.md`. The HTML file of a whole page carries its data, so Open shared can open it again.

Max approved the Opus 5.5 high-effort design on16November2026: “looks good, go ahead and implement that”. Approved source: docs/artifacts/artifact-workflow-export/artifact-header.html in the primary checkout.

Export opens a compact anchored card, about320px wide, with three icon-labelled format choices, filename, one export action, and a small result. No destination, appearance, include form or universal format grid. Preserve existing Copy controls.

Artifacts: HTML / PDF / Images (PNG). This page / All pages scope. Plan and Review: HTML / PDF / Markdown with pictures. Use light export appearance independently of viewer theme.

Plan and Review export only the human-facing step document; preserve recorded revision/approval and evidence mode. Export never approves, changes workflow state or publishes externally. No authored active scripts in a readable exported HTML file. Interactive artifacts become stills, labelled by page.

Export and formatted copy include the complete human-facing step document independently of visible folds. Embedded design references retain their authored width, exact named section and script-populated content through the bounded no-network capture. Different sections of one file remain distinct pictures. Formatted copy includes local PNG/JPEG/WebP/GIF evidence. Markdown packages preserve source order and captions with relative picture links.

PDF shows a screenshot or other picture once, as wide as the page allows; a tall one is made smaller to fit a page, and one longer than two pages runs on over them. A diagram the App drew keeps its overview at its source position and is followed by readable overlapping detail panels when fitting would shrink it below 75% of authored CSS size. A document holds at most 128 panels; a diagram beyond them keeps its overview alone, and the export never fails for it. Panels follow row-major order, identify their figure and position, and stay intact. Short panels share pages in normal document flow; tall panels move to the next page when needed. Short table identifiers and headings stay whole; long paths and URLs wrap within the page.

Actual file generation must succeed before success is shown. Browser downloads can confirm only initiation: use “Download started” rather than claiming a saved local path. Show/reveal is offered only with a real local capability and confirmed saved file. File generation failures retain choices and offer retry.

In the desktop App every export opens the operating system's Save dialog, where the person chooses its folder and filename and confirms any replacement. Save, cancellation and failure are correlated with that export. Cancel leaves no export or Downloads fallback. Saved appears only after the selected file is published successfully. The selected path stays on the viewing computer, including for a remote project's document.

Opening, closing, outside click, Escape, arrow keys, focus return, disabled/busy, success and error are covered. Keep the button reachable in compact headers (overflow action if necessary). No uploads, external connectors, OAuth or direct Jira/Confluence/Git publishing.

Implementation: native Base UI Popover, existing Button and Lucide icons. PDF/PNG generation uses the existing bounded no-network Chrome renderer. Export generation is on-demand and reaps temporary processes/files; no new watchers or polls.

The Workflow document grammar and phase texts are unchanged. The local step pages gain the shared export card beside existing Copy. Demo documents continue to use the same source components. No approval/control flow changes.

## Selected designs

A selected artifact section and script-only design use the bounded offline renderer. HTML and PDF carry the resulting still without running authored code. A missing target or empty render cannot be reported as a successful export. A Plan's immutable picture stays associated with the selected revision and state.

The Plan's idle preview shows the captured PNG for its exact page and section when one is available. A frozen selection can show its retained image directly. Opening or annotating the preview loads the interactive page and returns focus to the same control on close. A Plan without a retained picture uses the existing preview, with the same section and theme controls.

## The page of a stop

Export at a stop exports the page the agent drew, with the line of facts and the proof rows written into it. HTML keeps its switches; PDF, picture and print show every side of a switch, each with its caption (`data-ql-view`); a page break may fall between two sides, never inside one that fits a page. Markdown holds the page's headings, paragraphs, lists, tables and code, and a picture for each drawing when Chrome is available. Copying with formatting carries the same content for Jira, Confluence and documents; QualityLayer holds no login for them. A stop without a page, and the Reader, export the document as above. The pull request's text, the commit message and the terminal's reading of a Plan come from the same words.
