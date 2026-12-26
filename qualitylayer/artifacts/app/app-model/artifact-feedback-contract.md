# Approved deliberate feedback on artifacts

Max approved the Opus 5.5 high-effort design on 16 November 2026: “Alright, looks good. Please implement it like that”. Approved source: `artifact-feedback.html` (copied unchanged from `docs/artifacts/artifact-interaction-feedback/artifact-canvas.html` in the primary checkout).

Clicking, dragging and selecting text on an artifact always use the artifact. Nothing the page shows decides whether a plain click is feedback.

- **Annotate** toolbar button (message-square-plus icon, `aria-pressed`; called Feedback until 26 December 2026) sits before Edit and Share. It is labelled on wide headers, icon-only with its accessible name in compact headers, and never hidden.
- **Armed, one shot:** the page is held, so no click, key, drag or context menu reaches it. The page shows a crosshair and an accent ring, and a hint pill reads "Click a spot or drag an area" with an Esc chip. One click marks a spot and an 8 px or longer drag marks an area. The quick field opens at the mark and the mode ends.
- **Keyboard:** while armed, focus moves into the page; Tab moves between its controls; Enter or Space marks the focused element instead of pressing it.
- **Words:** selecting text keeps normal selection and copy. A small Annotate chip appears by the selection; choosing it marks the passage.
- **Cancel:** Esc, the pill's Esc chip or the button again leave the mode and return focus to Annotate. Esc or Cancel in the quick field drops the mark and returns focus.
- **Touch and narrow:** while armed, a tap is a spot and a drag is an area. The page only stops scrolling while armed.
- Option-click no longer marks.

Every mark goes into the existing quick field and feedback record; nothing else changes. Marking gives no approval and changes no workflow state.

Bridge messages from the artifact frame stay untrusted: source-window check, shape and bounds validation, sandboxed frame, no network.

## Approved multi-place element/area annotations on planned screens (#268, 26 November 2026)

Max approved `artifact-design-annotations.html` on 26 November 2026: “All right, please exactly do it like that. Implement everything, test everything, and then go ahead and release a new version.”

- **Direct from Plan previews:** `ArtifactPreview` adds an **Annotate** button beside **Open in card** when feedback is available on a live task Plan. Clicking **Annotate** opens `ArtifactPreviewDialog` directly in armed multi-place Annotate mode.
- **Multi-place batching:** Annotate stays armed across multiple clicks (snapping to element bounding boxes) and dragged rectangles (`>= 8 px`), rendering persistent numbered overlays (`1`, `2`, `3`…) inside the frame and accumulating notes in a side tray before sending all pinned notes together in one turn to the planner.
- **Element identity context:** `artifact-bridge.ts` captures sanitized element metadata (`id`, `data-testid`, `tag`, `role`, short visible text, concise CSS selector, bounding `rect`) for element clicks and every identified element overlapping a dragged rectangle (`targets[]`). `ArtifactAnchor` carries these as backward-compatible optional fields (`kind`, `rect`, `target`, `targets`).
- **Use screen preserved:** Switching to **Use screen** or pressing **Esc** restores normal artifact interaction unchanged.

## Approved Option A scroll-safe composer & inline annotation editing (#269, 27 November 2026)

Max approved Option A from the before/after artifact (`annotate-scroll-and-edit`) on 27 November 2026: “Yeah, I will go for option A, so please incorporate and fix everything.”

- **Independent scroll panes & pinned composer slot:** `FullscreenDialog` (`overflowHidden`) + `.dg-ann-split` (`height: 100%`) lock the split view to the dialog height so the screen preview scrolls independently while the right `Annotations` tray stays pinned full-height at any `scrollY`. `DraftMarkEditor` renders in a dedicated non-scrolling top slot (`.dg-ann-composer-slot`) right below the tray tabs, so clicking an element at any scroll depth or with many staged pins keeps the textbox immediately visible and focused. Clicking a staged pin scrolls the preview smoothly to that pin.
- **Preview dialog (20 Dec 2026):** the Plan preview's Annotate tray (staged pins, Pin / Multi, Send to planner) is retired; Annotate points and asks with the same quick-ask bar as artifact pages (see the 20 December section).
- **Screen pager (27 Nov 2026):** `ArtifactPreviewDialog` adds `< k / N · Screen >` paging across sibling Plan `Interface` HTML screens (skipping code screens) and multi-section artifacts (`ArrowLeft`/`ArrowRight` active only outside text inputs; hidden on single-screen previews).

## Approved point and ask everywhere (decisions 15.5.2, rows 5, 6 and 8, 20 December 2026)

Max chose option B on each row of `docs/artifacts/decisions-15-5-2/index.html`. They replace the tray, Pin / Multi, inline pin editing and the Planner context tab above.

- **Pick the agent in the bar (row 5):** with no agent working on a Library artifact, the quick field shows the App's one-row agent picker (agent · model · effort) in place of the agent's name; Send starts that agent with the words, places and files in one step (the agent panel's own Start and send request, run at once). The choice is shared with the panel's start card. Not started, the words wait in the panel with its reason. With an agent working, the field sends to it as before.
- **Point-and-ask bar in the Plan's preview dialog (row 6):** Annotate in `ArtifactPreviewDialog` chooses places as Annotate does on an artifact page, and the same quick field opens at them inside the dialog. The words go to the task's planner session; with no session open, they are kept as the screen's feedback, which wakes the planner. Drawn in `artifact-design-annotations.html`. Plan wireframes get no pointing (option C was not chosen).
- **Pointing precision (row 8):** after **+** the next click adds a place (a place already chosen adds nothing and + stays on); + shows `aria-pressed` and the hint reads "Click another place to add it"; parts inside open shadow roots can be chosen; a chosen place is measured again when the page reflows, so its outline and pins follow it. Several places carry their number above the top-left corner bracket.

## Approved Edit on an artifact (26 December 2026)

Max approved Edit with the share design (`docs/artifacts/share-and-open`): the same tools on a stop's page and on an artifact, by the same code. It replaces "the agent makes every edit" above for words, alignment and the space above a text; anything else stays a request to the agent.

- **Edit** stands after Annotate with a pencil and turns the bar's right side into its own tools in place: Undo, Redo, align left, center, right, Space above, Variations, Source and history, the number of texts changed, Done. The artifact's name and page picker stay; the canvas does not move. The tools fold by the room there is: words first, then alignment and space in one menu; the number of changes always stands. With Variations open only Variations, Source and history, the number and Done stay, because each variation brings its own tools.
- **Typing** happens in the page. Enter or a click elsewhere keeps the text, Escape puts it back. The page's own buttons and links rest meanwhile. Pasted text arrives as plain words.
- **Untrusted page:** the frame can only name a text of the source by its number and give new words and the numbers of that text's own inner elements. Shape, length and order are checked in the App and again on the server, which escapes every word and never takes markup.
- **Not offered** on an archived artifact, one whose pages are the project's own source, a read-only view, or a page the guard locks (`workflow/stop-page-contract.md`). Texts drawn by a page's script, preformatted text and labels inside SVG are not changed by hand.
- **Space above** is a margin, or padding where a margin moves nothing (a text that begins its section).
- **At a stop that takes a decision** the quick field asks when its words go: With your decision, or Ask now.
