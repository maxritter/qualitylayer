# Approved deliberate feedback on artifacts

## Reviewing requests beside the canvas (30 December 2026)

- **Comments** opens next to the Task or Library artifact. Its count includes open requests and requests the agent has addressed. Pins, the previous and next buttons, and J and K move through outstanding requests. Resolved requests remain in the panel and can be reopened.
- Edit and selected passages use the existing agent delivery path. Each sent request keeps the exact source revision and places from when it was written, including when another revision lands while the field is open.
- The agent can attach a note to a request and name the saved revision that addresses it. Resolve and Reopen belong to the reviewer and are independent of workflow decisions.
- A pin follows its identified target. If a target is missing, the panel keeps its original label and revision, with no pin pointing elsewhere.

## One Edit (27 December 2026)

Max approved the bars in `docs/artifacts/top-bars`. One **Edit** takes the place of Annotate and Edit, on an artifact and on a stop's page, by the same code. The Plan's screen preview and Verify's screens have their own button, **Comment**. The dated sections below still say Annotate or Feedback: the button is Edit on a page and Comment on those screens.

- **Door:** Edit, with a pencil. Where nobody can type (read-only, archived, the project's own source, a structured design) it is **Comment**, with a message icon.
- **While it is on** the bar says "Click a text to rewrite it, or anything to say what should change" and holds the number of edits and comments, Undo, Redo, Cancel and Done. Zoom, theme and the page picker stay.
- **At a text:** alignment, Space above and **Tell the agent…** stand beside the text; they are not in the bar.
- **Anywhere else** the field opens at the place, with its path, + for another place, files, Change this page or Try as a variation, and **Comment**. The comment waits there as a pin and can be opened again, saved or removed.
- **Done and send** saves the edits and takes all comments to the page's agent in one message. Edits alone are sent only to an agent that is at work; else, and always where nobody works on the task, the button is **Done**: edits alone start no agent, and a comment waits for the next one. With no agent on a Library artifact it starts the one chosen in the agent panel; the field says when that agent asks for no permission.
- **At a stop that takes a decision** the bar says "Comments go with your decision" and the button is Done. On the Plan it is Done and send.
- **Cancel** and Done wait until the page's changes are read. Cancel asks once when something would be lost, and brings back the page as it was when Edit was opened, its Undo included. If someone else changed the page meanwhile, it overwrites nothing and says “The page changed meanwhile. Your latest edits stay on it.” When the earlier page is not kept any more: “The page from before could not be brought back. Your latest edits stay on it.” Edits made before Edit was opened are not counted in the bar and stay: “1 edit from before stays on the page.” Each window takes back only its own changes, also after it was loaded again; what another window or an earlier start of the App left unfinished stays on the page.
- **A comment is the page's own until the agent has received it.** Sent while the agent works, it waits in the App: the bar says "Claude Code reads it next", and pressing Edit takes it back onto the page. It leaves the page when the agent has it. After the App was loaded again, or when the agent ended first, it stands on the page and the bar says "1 comment not sent", also in the Plan's first row, where a click opens Edit. Words with their files are kept in this window only. The agent counts as told of the edits by the same rule. At a stop that takes a decision each comment stays on the page until the stop has it, and Done waits for one that is on its way, a retry too.
- **A menu open in the agent's terminal** takes no comment: "A menu is open in the terminal. Close it, then send again." Edit stays open with everything in it.
- **Outside Edit** clicks, drags and copying use the page. Selected words offer a **Comment** chip; its field sends at once, or asks "With your decision" or "Ask now" at a stop that takes a decision.

## Marking a spot (16 November 2026)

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

- **Edit** puts its tools in the bar in place, as the first section says. The artifact's name and page picker stay; the canvas does not move.
- **Typing** happens in the page. Enter or a click elsewhere keeps the text, Escape puts it back. The page's own buttons and links rest meanwhile. Pasted text arrives as plain words.
- **Untrusted page:** the frame can only name a text of the source by its number and give new words and the numbers of that text's own inner elements. Shape, length and order are checked in the App and again on the server, which escapes every word and never takes markup.
- **Not offered** on an archived artifact, one whose pages are the project's own source, a read-only view, or a page the guard locks (`workflow/stop-page-contract.md`). Texts drawn by a page's script, preformatted text and labels inside SVG are not changed by hand.
- **Space above** is a margin, or padding where a margin moves nothing (a text that begins its section).
- **At a stop that takes a decision** the quick field asks when its words go: With your decision, or Ask now.
