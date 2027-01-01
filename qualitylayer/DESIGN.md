---
name: QualityLayer
description: A quiet task workspace with readable documents, precise controls and color reserved for action, attention, proof and failure.
colors:
  bg: "#ffffff"
  bg-dark: "#0a0a0a"
  text: "#171717"
  text-dark: "#ededed"
  muted: "#4d4d4d"
  muted-dark: "#a1a1a1"
  border: "#e6e6e6"
  border-dark: "#2e2e2e"
  accent: "#2076c5"
  accent-dark: "#5da3e5"
  accent-hover: "#1a649f"
  accent-hover-dark: "#79b5ec"
  amber: "#f7b23b"
  amber-ink: "#925c05"
  amber-ink-dark: "#f7b23b"
  check: "oklch(0.52 0.16 300)"
  check-dark: "oklch(0.72 0.12 300)"
  danger: "hsl(358 66% 48%)"
  danger-dark: "hsl(358 100% 69%)"
typography:
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.6
  title:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 600
    lineHeight: 1.3
  ui:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
  command:
    fontFamily: "Geist Mono, ui-monospace, Menlo, monospace"
    fontSize: "12.5px"
    fontWeight: 400
  reading:
    fontFamily: "Atkinson Hyperlegible Next, Geist, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  control: "8px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    rounded: "{rounded.control}"
    height: "30px"
    padding: "0 12px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
---

# QualityLayer design

## Overview

Use the approved unified App Model and Max's latest decisions as the visual authority. Preserve the production Geist and Geist Mono fonts, neutral surfaces, existing Base UI/shadcn components, CSS ownership and established `--ql-*` tokens.

QualityLayer is a working tool for people planning and shipping coding tasks with agents. Its identity is a quiet Geist workspace: readable documents, hairlines and precise actions. The task carries the content; decoration does not compete with it. Use the existing QualityLayer mark and wordmark.

Keep the everyday UI clean, minimal and self-explaining. Memory, workflow change tracking and other complex systems should work without teaching the person their implementation or limitations. Use useful defaults and familiar controls; put technical explanations and diagnostics in optional details. Show a brief, actionable message when a real problem needs attention, and disclose consequential choices where the person makes them.

The local App Model, registered by `.qualitylayer/artifacts/app-model/artifact.json`, supplies the reference states and wording. Later explicit decisions override old handoffs. Review and artifact iteration happen in QualityLayer; its local model has no Claude Design runtime dependency. This file covers shared branding, the App and the website. Website `--mx-*` buttons and display type have their own scale. Production App colors come from `qualitylayer/src/ui/brand/palette.css`; measurements and behavior come from `qualitylayer/src/ui/kit/`, `qualitylayer/src/ui/shell/`, `qualitylayer/src/ui/turn/`, `qualitylayer/src/ui/reader/` and `qualitylayer/src/ui/step-page/`. Resolve differences explicitly rather than copying an older prototype.

## Layout

A task uses one shared header across its steps. The arrow beside the agent opens its details; avoid repeated agent/status rows. Show a question or decision only when a human choice is needed. Answered decisions and routine proof are content of the page. The page of the decision precedes approval in the shared header. Future steps stay quiet until reached, and explicit Files remain available without forced reader folding.

The sidebar leads to Home, Board, Artifacts and Factories. Factories shows Standard first, then the repositories' own factories and the built-in ones as the same cards; a card shows its stages as icons and names its repository and where it is the default. Its Studio shows one factory's Blueprint, Runs, Automations and Definition, with one panel beside the drawing. The panel shows the whole factory or the selected stage: where a change goes, who works, the approval and session, the checks, the page and the instructions, always in this order. Under a row stands only what differs, with Reset. What is not saved or not in Git is one line at the panel's end, and below it one field asks an agent; while an agent works, its session takes the panel's place. Its draft marks stages New, Changed or Removed and offers Show changes, Discard… and Use it.

### Page header

Home, Board, Artifacts and Factories open with the same header (`kit/PageHead.tsx`), so the title and the main action never move between pages. Any other top-level list page takes it too:

- One 56px row on a 24px gutter: the title at 19px/600, what the page is scoped to beside it (the project picker, with the sidebar's tiles) and any page status; on the right the search, quiet actions, and the one filled action last.
- A page with views has a second 42px row: its tabs (a 14px mark and a word, a text-coloured underline on the open one). What adjusts the page, such as the Board's Filter, stands beside the search: one menu whose button names the choice while one is on. What adjusts one lane, such as pausing new starts or how far back Shipped goes, stands in that lane's head. The hairline closes the header; it stays while the page scrolls under it.
- Every control in the first row is 30px high. Content starts on the same gutter and fills the page; only prose keeps a reading width.
- Rare actions go in a ⋯ menu before the side panel's toggle. A page of one record leads with a quiet way back to its list.
- Nothing yet: the title alone, then `PageEmpty` with a mark, one line and the action that starts it; no search, filter or second copy of that action. Nothing found: `PageNoMatch`, one line with the way out.

A task and a chat have two rows of their own (below). An artifact or design opened from Artifacts keeps its own bar, one row: back, project, name, page, its facts, zoom, the page's theme, Edit, Share, ⋯ and the agent button. A structured design keeps its views on a row below.

Home's Needs you holds the questions, approvals and stopped agents that wait for the person and opens the exact target. Running is separate. No agent follows for open tasks nobody works on that ask nothing: quiet one-line rows, left out when there are none and never counted as Needs you, in Home and the sidebar alike. Recently finished comes last. An empty group is its heading and a zero, and with nothing waiting or running one All clear line stands for both. Home shows no cost and has no notification setup; notification configuration belongs in Settings. Use compact title/status/action rows with a clear step and destination. Inspect the rows at 1440 × 900 and 1024 × 720 in both themes. Inside a task, *What it cost* stands in ⋯; each fresh opening starts with all step rows collapsed, while explicit expansions remain during that opening. Keep known estimates, unpriced-use disclosures and estimate details behind it. An explicit decision about funding more work still exposes its estimate when the person makes that decision.

Artifacts has a header of one row: the count, the project picker, the search, one View menu, Open shared and New artifact. View holds the sort, List or Gallery, the archive and Recently deleted; while the archive is open, a mark beside the picker says so and leads back. As the row narrows, buttons lose their words, never their names. Foldable project groups contain compact rows; start with 8 rows per project and reveal 25 more on demand. A project drags by its head and moves or hides from its ⋯ menu, on the same order and hidden flags as the task list; hidden projects stay under one line at the end. Starred Favorites sit on top. Previews open only when requested. Search spans title, purpose, project, page and folder; filters, sort, folds, revealed rows, scroll and focus survive opening and returning. Working drafts live in task Files. Library rows identify the tasks changing them and open the exact draft. Both row menus and full viewers provide the same real management actions: title/purpose rename without changing identity, independent copies, shared listings, archive/restore and recoverable delete/restore. Source-backed deletion affects the registration only and never removes application source. Draft viewers name their base and pages; saving creates a reusable copy and retains working files, while base updates stay at Verify. Missing/deleted bases must be explicit, and cross-project references retain owner identity. Do not offer unsupported physical moves or duplicate In progress inventory (approved refinement, Max, 14 October 2026).

Two rows stand above every page of a task (Max, 27 December 2026). **The first is the task:** project, name and its Board card; what it asks of the person, one request with one button; the fact a decision rests on, or how far the agents are; the decision; Edit and Share of the open page as quiet icons; ⋯; the agent button. **The second is where the person is** (Max, 29 December 2026): every step by its name with its ring, for three of them or for ten, then *Code* with the number of files and *Markdown*. Only what moves around in the open page stands at its right end: the code's viewed count, next file and *View*, an artifact's zoom and theme, a Chat's Conversation and Terminal. A page draws its facts and tools into these rows and has no header of its own. When room is short finished steps fold into *3 done* and later ones into *2 more*; the step in view and every one that runs, waits or failed keeps its name. While a page is edited its hint stands where the facts were, Undo, Redo, Cancel and Done take the tools' place, and the decision is out of sight, so there is one filled button. A Chat has the same two rows, with *Chat*, *Code* and *Markdown* in the second. A permission is answered beside the name, never beside Approve. Everything rarer is in ⋯: first this page (Copy as, Compare, variations, Memory), then this task (Board, branch, factory, cost, folder, Archive, Delete). An artifact's bar follows the same order. There is no bell: while the task list is hidden its toggle carries the Needs-you count. Narrow reading space may put them in a separate scrollable row; they must not collide with actions or disappear into unexplained dots. Sidebar widths and open/closed state persist across step navigation. A sidebar stops at its usable minimum before a longer drag towards the outer edge collapses it immediately, without waiting for release. The left task list has 120 px of travel beyond its 200 px minimum; right panes have 200–240 px beyond their 280–320 px minimum. The collapsed 52 px left rail stays draggable, expands at 120 px raw width and keeps capture through the same gesture. Existing toggles restore the previous usable width; Enter toggles the focused splitter. Settings navigation and internal workspace dividers remain resize-only. Keep the active task reachable under filters.

After unresolved human choices are settled and the agent finishes the Plan, show its page with Approve Plan and Request changes in the first row, which forecasts nothing. The results to prove are approved with the whole Plan. Routine technical review findings are incorporated by the planner; only an unresolved human choice becomes a question. Full question forms belong inside tasks, with Home linking to their destinations.

Questions come in batches of 3 to 6 in Plan, and a Plan may ask none. The batch strip shows every member, one question is in focus, and its choices are one column of rows at every width: grade 2 and 3 rows fold their researched facts (the recommended row open, a thumbnail of its diagram beside them when it fits the side column at 80 % or more, under them otherwise). A rare late Plan choice stays in Your call and keeps Approve locked until settled. The Plan review starts with its first full draft; while it still reads, the person can read the Plan, and approving then asks them to confirm.

Implement needs no approval: the approved Plan opens the build, and the agent builds and tests in its own way. `qualitylayer done` then runs the checks and scans side by side, hands the change to the reviewers that are due (none for a small one) and opens the person's review. A fix gets a second look only at what failed and what moved. What truly cannot be fixed stays red or not shown, with the agent's reason. Something only the person can supply becomes a question; the rest of the work goes on.

### One frame for every stage

Every stage of every factory uses one frame (`ui/steps/StageFrame.tsx`): it draws its facts, tools and menu rows into the task's two rows and has no title row of its own. Nothing asks what a stage is called. Below it stands one of three bodies (Max, 23 and 27 December 2026):

- **The stop** (`ui/steps/stop/`), where the person decides. Top to bottom: short lines only when they say something (*older than the code* or *changed since your approval* with View the change), then the page the agent drew at its full length without a scroll of its own, then after the build **How it was proven** as a count, with a row only for each result that is still open (failed, not shown, or left open with its reason) and those that hold behind a click, then **Behind this page**: a row each for the checks, *Decided with you* with a way to change each answer, the second opinion, the screens, comments and what was amended while building, opening in place. The App draws those rows natively in the page's own column, because a script inside the page could repaint them; a row opens its evidence. Without a page the plain document stands there, for a result in the order of a pull request and never the approved plan again, and while an agent is live the line *The page is being drawn*. The page brings its own form: QualityLayer sets no sections, tabs or folds on it.
- **The build** (`ui/steps/implement/`), while agents build: the slices of the plan with their tasks, ticked as the agent ticks them, and at the task in work the running tool, the last lines the agent said and its helpers. They stay after the build. Without slices the step in work stands large between the steps of the agent's own list that are done and those to come (from five on they fold into one row). Beside it the changed files with their size, the largest first, and the approved page, small. An agent without a list shows its last line there. A build that stands still says since when and, when recorded, why. No cards, percentages or graph, and nothing waits for the person.
- **The list** (`ui/steps/progress/`), while agents do anything else. One row per check, reviewer or point of the agent's own list, with a mark, the name and where it stands (`working · 18 min`, `Failed · 3 findings`). Every row is closed until the person opens it, a failed one too, and stays open while its result changes. While agents are on a failure it reads *being fixed* and stays calm; red is for a failure nobody works on. After 12 rows, Show all. In Verify the list has the look of the build's page: what goes on now stands large above it, what runs comes first, and beside it *What it must do*, the agreed points with a tick for each that is proven.

A factory's own stage without a drawn page is one card in the list's look (`ui/steps/stage-card/`), in every state: on top what counts now (your decision, what the agent does, the result by what it is), below it what the factory says of the stage. Its `outputs` sentence is a promise and stands only as *To deliver*, never as the result. Where the card waits for the person, *Before this* lists the steps that led there.

**The facts** are computed once from the records and used by the App, the panel in Herdr, exports and pull requests: *6 of 6 proven*, *All checks passed*, or what is open (failed, not run, red before this change, code changed since). They stand outside the page's frame, so they are what an approval rests on. The first row shows the count and the worst of what can change the decision: a failed or red check. When the code changed since, it shows that alone, because the count was given on other code. Every other fact is a row of Behind this page. A check that did not run stands there with its reason, and by its name in the list it opens, never counted as passed. After the approval the first row holds none of them.

**The Code side** is the tab *Code* after the steps, with its number of files, from the first changed file on and the same from every step. The two rows stay; what can be done with the code stands in the second: how much is viewed, the previous and next file, and one *View* menu. A click on a step leads back. It shows one flat list of files by path with one net diff each, and viewed marks that survive a commit of the same text. An opened file stays still while agents write; *Newer version of N files · Show newest* is the person's click. A comment on a line goes at once while agents work and waits for the decision at a stop.

Verify, once it turns to the person, uses the same header approval area as Plan. Failed or human-only evidence never becomes a pass through approval. A shipped task retains its pull request and follow-up threads; an open pull request keeps the task open until merge.

Each step has one Markdown file: the agent writes `01-plan.md`, QualityLayer writes `02-implement.md` and `03-verify.md` from its records. Artifacts, reviews and records stand beside them. They are also the plain document of a stop without a page; the Reader opens each whole. No page has a Look here or open-items list (Max, 6 November 2026). An agent-resolvable failure, stopped helper, untraced area or pre-existing red check belongs in the list or the checks behind the facts. P1 waiting for Plan approval is not an extra alert. Unresolved final approvals and human gates remain visible. Every part fits beside the Agent sidebar; a second column appears only above 600 px and carries nothing missing from the narrow layout. *Markdown* after *Code* opens the file of the step the person came from, with the three files by their names and *For you* or *For agents* above it; a step without its file says so in one line. It is the same Reader that Files opens. A file's sections stand beside it where the window is wide enough, and otherwise, as on every page, as short lines at its edge that open On this page; fewer than three headings show nothing. Files groups Documents, Artifacts, Reviews and Records; only reviews that ran are listed. New states belong to the existing App Model.

The artifact viewer has one switch, Page or Variations. It stands in the bar from the first variation on; before that ⋯ offers Try a variation. Page is the interactive page, and Edit changes it: a text by hand or by comment, anything else by comment. Where nobody can type, the button is Comment. Variations tries other versions beside the page: the empty place offers the first one, versions stand side by side, and Use this version makes one the page, with Undo. Preview, Screen map and Links are views inside it. A task's artifact shares the task's header row. Details holds the artifact's title and purpose, native source editing, duplication, renaming and revision restoration; edits survive a failed save and stale writes are refused. Keep these tools within the task's existing shared header and Files navigation.

Use the existing spacing rhythm, usually 4, 8, 12, 16 and 24px, and component reading-width constraints. Check 1440×900 and 1024×720 in both themes, including narrow desktop layouts with both panes open. Only deliberate tracks scroll horizontally; the page must not overflow.

## Colors

Blue marks actions and agent work, amber genuine human attention, violet recorded checks, green (`--ql-pass`, the diff view's added-lines green) a passed row and the person's approval, and red a failure. A step strip (Home, the sidebar) also wears the task's broad stage: teal for planning (Plan), blue for building (Implement) and violet for checking (Verify); its current step turns amber when the task needs you and red when it stopped. Amber stays on small marks (the dot or ring, the "Your turn" word, counts, chips, the step disc), never on a card's frame, header band or fill (Max, 6 November 2026), and on the one button that names the next move of a waiting Board card (Max, 31 December 2026); a container that needs an edge takes the neutral hairline, and a real warning keeps its own mark. Usage charts give each agent one colour as a palette token (`--ql-agent-claude-code` terracotta, `--ql-agent-codex` blue, `--ql-agent-pi` aqua, `--ql-agent-opencode` violet, `--ql-agent-cursor` slate, `--ql-agent-grok` magenta, `--ql-agent-antigravity` teal), checked as a set in both themes, and each legend entry also carries the agent's mark; text never wears a series colour, and the kinds of token and the speeds use one neutral ramp. Retain `--ql-amber-edge` values **#9d6607** in light and **#f7b23b** in dark/system dark. Answered content and document passages use neutral surfaces. Use existing contrast-safe token variants for small colored text, with visible keyboard focus.

The frontmatter pairs are extracted from the production palette. `--ql-amber` stays #f7b23b; light-theme text and edges use its ink/edge tokens. Use the theme's text-on-accent value. Check muted text on selected, tinted and nested surfaces as well as the page ground. System preference is the default; an explicit theme overrides it and persists. Both themes are release requirements.

## Typography

Use self-hosted Geist for prose, headings and controls. Geist Mono belongs to commands, paths, filenames and keyboard hints, where exact characters matter. Managed document sections use 14px body at 1.6 leading, 19px/600 titles at 1.3, 13px/500 controls, and 12–13.5px metadata/code according to the existing component. Preserve established local variants rather than forcing every role to one size. Website hero sizes are not App sizes.

The person may replace Geist in Settings › Appearance › Font with the system font or self-hosted Atkinson Hyperlegible Next, chosen for low vision; each sets within a few percent of Geist's width. Write App text through `var(--font-sans)` (or `--ql-font-text`), never a literal `Geist`, so the choice reaches it; Geist Mono and the terminal font stay. Settings › Appearance › Text size zooms the installed App's whole window (90 to 130 %, so the 1280 px window keeps its sidebar), so every size here scales together; never size text in viewport units or compensate for the zoom.

Use sentence case and readable wrapping. Small uppercase navigation group labels serve scanning, not decoration. Changing costs, counts and durations use tabular numerals and stable space so polling does not move navigation. Truncated task names retain the full accessible name or tooltip.

## Elevation & Depth

Tone changes and hairlines separate workspace regions. Cards group related work or controls; avoid placing a card around every paragraph. The existing product-window shadow is `0 16px 48px rgb(0 0 0 / 10%)` in light and `0 16px 48px rgb(0 0 0 / 35%)` in dark. Anchored popovers use the existing overlay treatment and escape pane clipping. Avoid ornamental glow, glass and gradients.

## Shapes

Icons are Lucide only, copied node for node into the App Model's `icons.jsx`. One icon means one thing everywhere: the App Model keeps a single meaning map (`QL.ICON` in `parts.jsx`, e.g. effort low→`signal-low` … extra high→`signal`, an agent's own settings→`file-cog`, permission ask→`hand`, auto→`sparkles`, bypass→`shield-alert`, level engineering→`code-xml`, product→`compass`, runs in the App→`app-window`, every terminal→`square-terminal`, running outside QualityLayer→`arrow-up-right`, back to the agent→`arrow-left`, closing a terminal→`x`, Conversation view→`bot-message-square`, the agent drafting→`bot`, Feedback→`messages-square`, edit a page→`pencil`, comment on a page→`message-square`, the Library and Artifacts→`shapes`, installed→`circle-check`, out of date→`triangle-alert`, not installed→`circle-dashed`; usage: billing by plan→`gauge`, API key→`key-round`, gateway→`network`, cost→`coins`, tokens→`binary`, sessions→`cpu`, fast tier→`zap`, changed files→`file-diff`; `sliders-horizontal` adjusts a view and marks Settings › General; added with the UI review, Max, 31 October 2026: a diagram by its kind: flow→`spline`, sequence→`arrow-right-left`, state→`waypoints`, architecture→`blocks`, with the kind in words, the time it takes to read→`clock` (shared with the digest's time), what a choice adds→`circle-plus`, evidence for a fact→`clipboard-check`, a ready prompt→`clipboard`, why a choice holds→`info` (shared with Details), take the recommendation→`thumbs-up` and take all remaining→`chevrons-right`, after a slice or a match under its section→`corner-down-right`, an import→`download`, a page to share→`share`, open what somebody shared→`import`, open for anyone with the link→`globe`, open with a password→`lock`, unsure→`circle-dashed` (shared with not installed: not established), being written→`loader-circle`, a helper agent→`bot`, in the Workflow artifact's legend shown on the page→`eye`, folded→`chevrons-down-up` and read in the Reader→`book-open` (shared with Docs: reading), a risk→`triangle-alert` (shared with out of date: watch this), a guard or trust boundary→`shield`, tasks→`list-todo`, the steps of a build→`list-tree`, saved→`check`, a held or locked action→`lock` (shared with read-only), stopping agents→`circle-stop`, the last 7 days→`calendar-days`, 30 days→`calendar-range`, this month→`calendar`, a Board card's label→`tag` (shared with a release), its priority→`flag`, the card it waits for→`lock-keyhole`, an artifact's page→`file`, the steps' Markdown→the file's own mark, for you→`user-round` (shared with the person), for agents→`bot` (shared with a helper agent), what was made since the approval→`history`, an artboard→`frame`, memory and saved lessons→`brain`, ask why a line is there→`message-circle-question-mark`, all files viewed→`check-check`, clear viewed→`rotate-ccw`, open every decision→`chevrons-up-down` and close every decision→`chevrons-down-up`, compare artboards→`columns-2`, save to the Library→`pin`, frame height and the space above a text→`move-vertical`, show and hide a typed password→`eye` and `eye-off`, a page's source→`code-xml`, a commit→`git-commit`, fold into a base→`git-merge`, follow→`bell-plus`, a Find field→`search`, zoom→`zoom-in` and `zoom-out`; on the design canvas, added 21 December 2026: put a view in the request→`list-plus`, an editable variation→`copy-plus`, a note→`sticky-note`, a reference picture→`image-plus`, a heading→`heading`, text→`type` and a control→`square-mouse-pointer`, front and back→`bring-to-front` and `send-to-back`, a component→`component`, an edge-case flow→`split`, the running product→`monitor-play`, a capture→`camera`, a recording→`film`, Use in Plan→`file-plus`, follow the agent→`locate-fixed`; how a result is proven: a test→`flask-conical`, a screenshot→`camera`, the person→`user-round`), and a new icon joins that map before it is used. An icon is added only where it carries meaning: a choice whose options differ in kind, a status word, a menu row, a tab, or a Settings row. Every Settings row leads with an icon from the meaning map; a list row leads with its mark (agent, avatar or kind) instead. Field labels carry no icons, except the start cards' label column, where each row leads with its mark. Sizes: 13px in segmented choices and tabs, 14px in selects, menus, status words and the Conversation footer, 15px leading a Settings row. Menus take the width of their longest row up to 340px; a select's list escapes clipping parents and opens upward when the room below is short; menu triggers in a toolbar are icon buttons with tooltips. Icons are dim and turn text-coloured when their option is chosen; colour is reserved for amber (needs the person) and red (failure). Agent and file marks stay brand and kind marks, never meaning icons.

Standard controls use the existing 8px radius; nested controls keep their smaller component radius; pills use 999px. Status marks retain their meanings: working ring, neutral completed dot, outlined future mark and red failure mark. Reuse the existing Lucide/Base UI/shadcn primitives and CSS ownership instead of parallel versions of the same control.

## Icon treatment in forms and feedback

Carry the same compact Lucide language from navigation and agent controls into
forms, report sheets and their outcomes. Use an icon where it distinguishes a
choice, destination, section or state. Keep the label beside it; an icon does not
replace the words a person needs to understand an action.

- Report choices use `bug` for a problem and `sparkles` for an improvement. A
  sparkle communicates an idea here; it is not background decoration or a generic
  badge for AI. Keep the same choice icon in its preview and selected state.
- Use a quiet 14px icon in a control, destination or section row, 16px in
  navigation, and up to 18px beside a sheet title. Align the icon with the label's
  first line and reuse the existing control height, spacing and stroke weight.
  Neutral icons inherit the text colour when active; reserve semantic colour for
  the actual state. Show selection and status through words and shape as well.
- A sheet title may use one small neutral icon container. Keep fields plain and
  labelled; avoid putting a badge or icon on every input. System details,
  public preview, retry and success can carry their own meaningful icon.
- Import the real Lucide definition or reuse the existing icon map. A missing
  icon must not silently become a generic circle. Icons keep the same meaning
  across navigation, a form, its preview and the final state.
- Product reporting remains in the left sidebar's footer with Settings, Docs and
  appearance controls, on that same row rather than a separate line. Use Report
  bug / idea where it fits and a readable compact label at narrow sidebar widths.
  Keep the report card and its two issue-type choices consistent with New task.
  Keep the report's privacy notice short. Include the minimal system allowlist
  automatically in a System details disclosure, with no diagnostics toggle
  (Max, 31 October 2026). People add screenshots on GitHub; the sheet says so.
  Use a readable message-square-plus mark for the footer action;
  the bug/sparkle distinction belongs to the choices inside the card.
  It is a utility, not a primary navigation row beside Home, Board, Artifacts
  and Factories. Task feedback means comments for the agent.

For substantial UI work, follow the Claude second-opinion and personal visual
inspection rule in `AGENTS.md` before presenting designs to Max.

Ground each refinement in the current production components, tokens and visible
states. Standalone QualityLayer artifacts can carry the proposal when Max asks
for them; reuse the real shell and component anatomy rather than inventing a
different application. Show the proposed interactions before implementing them,
and align the required model/coverage records with an approved implementation.

## Components

Launch cards name the model's role: Planner for a new task and Lead for
implementation. The lead builds and delegates independent work when useful.
Mark the configured default and show the subagent default only when
applicable, with a short Settings action. Keep task prompts bordered and copyable.
Branch and folder summaries use compact aligned rows and plain path text. Default
footers and introductions do not repeat what the title, fields and action already
explain; reserve helper text for consequential choices and recovery. A ready card
needs no explanatory footer. Apply this consistently to planning and build cards.

The canonical App Model owns the Agent experience. Tasks and artifacts order the right sidebar as Conversation, Terminal, Files. Keep the start card in its existing surface. Start opens the agent's interactive program; Run it in my own agent supplies the stage-specific request. Closing the sidebar keeps the session running. The Agent view uses the space below the shared tab row, with one adjacent session menu and no second terminal toolbar, tab strip or bottom dock.

Conversation and Terminal are direct views of the same agent, in one compact row beside Files. Its launch card shows one title, a full-width artifact request when relevant, one row of agent, model and effort picks without labels or an Options fold (Max, 31 October 2026) and one Start action, then two quiet icon links with their words: Open a plain terminal (`square-terminal`) and Run it in my own agent (`arrow-up-right`). The session menu repeats them; the outside path appears only while no App session is live, since a live agent uses Move to my own agent. Only runnable installed agents belong in the disclosure. Workflow shells open at the task's project root; artifact shells and managed artifact agents open beside the registered artifact artifacts. A plain shell adds no QL request and shows one slim bar, Plain terminal · folder with Back to the agent (`arrow-left`); the tab row stays in place with Conversation and Terminal turned off while the shell shows, since they only redraw the agent. Going back never stops the shell: the card and menu then offer Return to the plain terminal (Running), and Close terminal (`x`) in its menu ends it and returns to the agent. Run it in my own agent is a dialog with the request, its folder, Close and Copy; it keeps the artifact draft. Unavailable App hosting names its reason beside the same links. Plan, Implement and Verify use the same composition while retaining the recorded stage and approval boundaries.

Both sidebar edges have a 16px grab area around their quiet divider. Pointer capture keeps a drag active over embedded artifacts; release, cancellation, blur, Escape and unmount restore the previous cursor and text selection. Apply at most one width update per animation frame, flush the last movement on release and skip unchanged preference writes. Grid width transitions stay off during dragging. The terminal cursor blinks by default and stays visible when unfocused; Appearance offers a steady cursor. A newly opened plain shell receives keyboard focus once it has control, while another focused input and watching windows retain their focus.

The browser renderer is xterm.js with WebGL; when WebGL is switched off or fails, the same terminal keeps drawing and offers Try WebGL again. Hidden views release their WebGL context. The detached host retains Restty's headless VT model and replay, sending a rebuilt screen when replay exceeds its budget. Reopening the Agent view retains the process, unsent input, selection and scroll. Session controls remain in the adjacent menu: Interrupt, Stop, Move to my own agent, Copy resume command, appearance and supported model, effort and permission changes. Terminal text defaults to 13px Geist Mono at compact spacing.

Label Watching independently of Stop capability, and say Connecting until the server has named the window's authority. Watching does not focus an input or take control of the agent. Type here instead takes control for the exact mounted window. Keep status concise: amber for an actual answer, neutral while starting or watching, and recovery controls when the session ended. Appearance settings cover font, spacing, colours, WebGL and scrollback. Esc inside a typing window goes to the agent; shell shortcuts must leave its keys alone. Raw terminal output remains synthetic in screenshots.

Permissions, session and Works in stay separate. Bypass has a per-run confirmation with Cancel. When the App's session has stopped, *Continue previous session* is the one filled button and *Continue in another agent…* a quiet link under it; where the native conversation cannot continue, *Continue in another agent…* is the button. While an agent works on the task outside the App, one line says so (*Claude Code works on this task*) and *Start another agent here* is folded. Retain the session's recorded output for recovery without leaving an ended terminal as the primary surface. Uncertain ownership or cleanup is a visible failure, never a successful stopped state. Other agents expose Stop, without guessed agent-specific controls. Show the actual launch capability and offer the terminal fallback with its reason when unavailable. These model states are local until publication approval.

Claude Code, Codex, Pi, Oh My Pi, OpenCode, Cursor, Grok, Antigravity and GitHub Copilot share the native agent vocabulary, and each carries its vendor's mark wherever it is named: sidebar rows, Home, the panel's tab, pickers, Settings and Setup. Files carry a mark for their kind in chips, Files and Verify. Launch flows offer runnable installed integrations in a compact choice, with Another agent as a quiet secondary action. Choose model, effort and workspace per launch. Settings › Models holds planning, full/small build-lead, helper, independent-review and second-opinion models per agent, including Claude's native build-subagent default; existing sessions keep their settings. Workflow reviewers remain separate. Preserve keyboard selection and each client's actual capabilities and provider-qualified model IDs. Another agent is terminal-only and receives connection instructions. The installed integrations belong to QualityLayer's manifest; the person's provider configuration stays theirs.

New task, New chat and New review ask what, in which project, then how. The request leads in one card with its kind, how it starts and its files; the rows under it share one label column, a 14px mark and a name before each control: Project, Runs, Factory, the agent under its role, Branch, Extra planners, Permissions. A row few people change shows its value and opens on demand; a second action stands at the row's end. The project of the page behind the card is already chosen. Start the build uses the same controls with a compact Agent selector and visible location, Lead/Effort/applicable subagent defaults, files and Workspace. Model defaults opens Settings without losing the draft. An App start creates a fresh session; outside mode shows its prompt and files instead of App-only model controls. Keep an existing terminal session's model and permissions intact; never insert a conversation-clearing command without an explicit user choice. A selected project path must not be repeated in three separate rows. At the Plan-to-build handover, show the build workspace and branch/worktree path before Start; the admitted build session cuts the Plan into slices and continues through Verify in that workspace.

Composition is reviewed on actual renders, separately from component provenance and mechanical checks. Shared controls must be inspected inside every consumer at normal and compact desktop widths in both themes. Primary actions, consequential branch warnings and retained-input/error states must remain evident. A matching App Model that reproduces the same poor composition must be corrected before implementation. Never approve a visual-reference update merely because tests pass.

- **Actions:** one obvious primary action for the current work. The compact kit button is 30px high, with 12px inline padding, 13px/500 text and an 8px radius. Responsive variants provide larger touch areas where needed. Preserve disabled, busy, success and failure behavior. The header or a dialog's footer owns the one filled button; a card or sidebar shows its action as secondary while a header primary exists, and the primary keeps its place between states and stays visible at 1024 × 720 (Max, 31 October 2026).
- **One fact, one place:** a state, count or name appears once per screen. The header and its chips own state, the page owns content; a person-only state has one name everywhere. A startup or waiting card is drawn in one surface, not on the page and in the Agent sidebar both.
- **Permissions:** an agent that starts without its own prompts says so once, in one quiet line with `shield-alert` and Change ("Runs without permission prompts"), wherever the App starts one. It is a setting the person chose, never an amber notice.
- **Hints:** a sentence under a labelled control is for a consequential choice or a recovery. Other explanations sit behind the kit's info mark (`InfoHint`: an `info` icon, its tooltip and the control's accessible description); errors and approvals keep their words.
- **Dialogs and popovers** open on their first field or first actionable row, never on the close control or a link, and return focus to their opener on close.
- **Large data:** every list, row, card and header holds with a Plan of 30 steps and 120 tasks, many projects and long names: nothing clips mid-word, overlaps or pushes the primary action out of view; long lists page, fold or scroll in place: a list past 4 to 12 rows shows a few rows and "Show all N", and a Plan past 6 decisions folds each to one row; a question has no frame to scroll in: a closed choice row clamps its first fact to two lines, the page scrolls, and the step's document folds to one row while questions wait. The source demo's `?scale=large` draws these amounts.
- **Questions:** one header line (Your turn, the batch title, the strip with every member), then one current question with its reason and relevant live artifact preview, numbered choices, a visible own-words field ("Or write your own answer…") and Send. No amber frame: amber marks only the Your turn mark and the current strip number. The card and its headings take focus from code (the next question after an answer) and never draw a frame; a focus ring shows on controls, from the keyboard only. While questions are open the step's document folds to one row (file, status, Read <Step>). Displayed hotkeys must work. Enter sends; Shift+Enter adds a line. Show delivery receipts and retry failures without parallel answer controls.
- **Agent status:** name the lead agent and show its real state. Its panel holds process/last-step/wait signals and grouped helpers; completed history folds. Escape closes it and restores focus. Ordinary activity is not repeated in the body.
- **Continuation:** normal launch cards do not ask for a goal mode. QualityLayer owns continuation through Implement and Verify's checks and stops at the person's final approval; a supported native `/goal` remains optional outside the normal flow. Explicit interrupt, real permission boundaries and a visible lack-of-progress blocker retain their meaning (Max,16October2026).
- **Agent colors:** preserve the native agent's ANSI colors. Interactive App launches advertise a true-color terminal and exclude inherited CLI color-suppression flags; the App's background choice must not turn the native program monochrome (Max,17October2026).
- **Artifact Activity:** one compact update summary precedes collapsed full history. File time alone never attributes an edit to an agent. Keep one sidebar toggle in the shared desktop header; only a compact modal sheet needs its own close control (Max,17October2026).
- **Documents:** file chip and full-size action belong to the document header. A section reached from the More in this document strip, the On this page outline or a link opens in the Reader; on an older task the path menu opens the agent version. Fold long answered histories while retaining every entry. Markdown copy/export preserves the artifact.
- **Implement:** what the agent does now, read from its session and the code; it reports nothing for the page. Build launch stays on the approved Plan and names the checkout, branch and pull request target. Available work continues while human prerequisites remain unresolved. Failed checks, stopped helpers and decision changes retain their progress and evidence; they stay progress, not items for the person. Existing genuine human decisions remain in Your turn. Plan stays on its step and artifacts remain in Files.
- **Verify while agents work:** one row each for Project checks and Security scans, then for the reviewers that are due: Security review, Independent review and, when it runs, Second opinion. The reviewers start together, once the checks have nothing left to fix. A row says its result in a few words; commands and findings open from it. A factory's own checks and reviewers are rows in the same list.
- **Files and artifacts:** Order the groups as Documents, Artifacts, Reviews, Library, Records; the task's memory record is a file in Records. Each row is one mono line; a state word appears only while a document runs, waits on the person, stopped or is not reached yet, and a review that ran carries the neutral done mark. Group headers hold counts and status, not explanations. Keep feedback counts and local-artifact disclosure in their group. Only the selected file exposes path actions. Viewer controls wrap between groups and retain working return, zoom, theme and viewport actions.
- **Feedback:** one word for what a person writes to the agent on a passage, a spot on a page or artifact, or a line. It is uncountable. What stays at a place on a page is a comment, and its button says Comment; GitHub's review comments keep their name. Report stays the product problem sent to QualityLayer. Field, API and CLI names keep `comments`. Send is the shared composer's action.
- **Settings:** reuse the same navigation, fields, buttons and overlays. Save/cancel/error states and a clear answer destination are part of the design. Settings replace the left sidebar with Back, a search and the sections with icons, in three runs split by a thin rule: how the work runs, how the App behaves for you, usage and About (Max, 5 November 2026); there is never a second rail, sub-page or Shortcuts page. The sections are General (New tasks, Your agent, Security data), Agents, Models, Sessions, Machines, Memory, Git and editor; Sharing, Webhooks, Notifications, Appearance; Usage, Licence and About. Permissions has no row in the sidebar. Every model choice lives in Models, one agent at a time. Every section has one lead line, every group a header, and status sits in that header. A Settings row is an icon, a short label and a hint of one or two lines (about 20 words) saying what the setting does for the person; how it works, limits, paths and privacy detail go in a fold at the group's foot or in the docs, never in the hint. A list in Settings shows a short page (the newest few, 10 per page with a search or filter) with its count in the header; a list that fits one page shows no search, filter or pager until it grows past one (Max, 31 October 2026). A pure on/off row uses a switch; a segmented choice is for options that differ in kind, each with its icon. Machines, Usage and About use the same rows as the other sections.
- **Sidebar rows:** Detailed rows are the default: age, an unread dot, then branch, pull request with its checks, and the agent's mark. The branch is its `git-branch` mark with the name in a tooltip when the row has no room for it, and no separator dangles when a fact is absent (Max, 31 October 2026). Two lines and One line remain in View. A Search row opens ⌘K, which leads with actions, then projects (⌘1–⌘9), tasks and the open task's files; `›` shows actions, `/` files.
- **Usage and Plan limits:** Used is the shared default, with Remaining available in Settings › Usage. A compact icon-led Usage display group holds percentages, the enabled macOS menu bar switch and optional daily total; Menu bar readings is a collapsed inline per-agent checklist of actual quota windows and daily dollars. Daily total has Off, API spend and All usage at API prices; the calculator/coins mark identifies totals, and provider marks identify individual readouts. Native credits remain credits. One template status item holds QL and up to three readouts within its width budget, then +N; full selected readings remain in its menu and tooltip. Quota column labels share the first reported agent's heading, aligned with values, with no empty label row. The sidebar trigger keeps its compact quota/cost faces; its popover has at most three quota summaries, one daily money line with partial state, Open Usage and running sessions. Detailed charts stay in Settings: period comparisons, stacked daily history, agent shares, token types/speeds and model/day breakdown. Shared money basis includes subscriptions only as explicitly labelled API-price value. Missing sources/rates are partial, stale data retains its age and reset quotas become unknown. Conversation usage follows the same percentage preference; plan chips remain quotas and metered session chips remain estimates.
- **Conversation:** a finished turn folds its thinking and tool calls into "Worked for …"; the answer, workflow events and anything that needs the person stay open. Files and commits are chips, a turn that changed files ends with its changes, and a strip of marks jumps between turns. The footer is one row under the message box: model, effort (hidden when the agent has none), the agent's own permission modes, then on the right the files this session changed ("5 files +120 −30", which opens Changes), the usage chip and the context ring. The chips fold to the row's measured width, never to a breakpoint: first the +/− counts, then the files to an icon and a number, then the usage to its icon, then the files go, and last the usage moves into the ring's popover. The pickers and the ring keep one line. The state line remains only for watching, loading and retrying. The pickers never move inside the message box: at 520 px they truncate there.
- **Task header:** the two rows described under *Page header*. The panel's first tab carries the agent's mark and name; the arrow beside it opens what the agent does now, with its helpers, running checks and the way to resume it. With the panel closed, the *Agent* button (*No agent* where nobody works) and that arrow stand at the end of the first row. Branch, cost, factory and folder are in ⋯, each with its value.
- **Shared composer:** reuse one quote, text field, attachments and Send for passages, artifact spots and code lines; the words go to the agent. A failed send keeps words and files and shows the error; empty and sending states disable Send.

## Do's and Don'ts

The Agent sidebar is the terminal surface for its current task or artifact. Order
tasks and artifacts as Conversation, Terminal, Files. Keep
launch choices out of an active terminal; restore them on process exit or
failure, with a quiet resume action when its native conversation can continue.
Remove the global bottom dock and its taskless launcher. Use the full sidebar
body without another border or frame. Preserve the session when navigating.

Handoff requests wrap and stay selectable at the actual available sidebar
width. Long requests and source paths have bounded, keyboard-scrollable regions
with copy actions kept visible. Put question recommendations on their own line
so they never compete with the choice label's width. Reflow against the
container's width, including beside a wide Agent pane.

Terminal scrollback uses native xterm wheel normalization at 2× sensitivity and
Alt fast scrolling, with immediate updates. Preserve reading position while
output arrives and native TUI mouse ownership. Do not add custom wheel timers,
acceleration or animation without evidence from the affected input path.

Home and sidebar groups are mutually exclusive per canonical task. Needs you
takes precedence over Running while a question, approval or review awaits the
person. Keep the alive agent's status inside that one row. A new App task is
already a real task in its selected project while Starting; do not invent a
prompt-named project or duplicate it as an unbound run.

Artifact previews in a question, a Chat or a document show the changed section or dialog at readable size,
then link to its exact canonical artifact page and stable section. A missing or
ambiguous section reports the problem instead of silently showing the whole
App. Use product-fidelity artifacts for appearance and interaction, Mermaid for
relationships and flows, and wireframes only for an unresolved spatial choice.
Use tables for command or option references: name the command, its purpose and
the relevant supported options. Choose a diagram when its relationships, order
or state changes explain something the table would lose; each visual earns its
space by helping the person understand or decide.
Wide authentic terminal text keeps horizontal and keyboard scrolling; give its
track and thumb enough contrast in the native App.

Clicking a preview enlarges it in a dismissible overlay above the same
place, preserving its location and rendered previews. Open full size is the
separate navigation action. Artifact pages, and tasks whose agent the person did not start in the App, start with their right sidebar closed;
the person opens an agent view or Files explicitly. Preview titles describe
the screen being rendered rather than an internal artifact name. Library update
times reflect the newest relevant source or registration edit or recorded
commit; an older commit date never hides newer local artifact changes.

Do preserve one focus point, accessible names, visible 2px accent focus, keyboard navigation and reduced-motion behavior. A working spinner conveys process state; avoid decorative motion. Check actual contrast and touch spacing. A 44px touch goal does not mean every compact desktop control has that visible height.

Do test real long documents, histories, costs and lists. Inputs, focus and scroll remain stable during background updates. Include loading, empty, stopped, failure, retry and completed states.

Don't reintroduce taskless Home questions, a standings table, individual criteria consent, a separate Approve page, routine review findings as human decisions, duplicate Plan/Artifact buttons during Implement, repeated status feeds or unpriced-token totals beside headline spend.

Use anti-slop as the quality filter and this document as the direction, alongside Impeccable. Load its UI, human/accessibility, mobile and copy skills as relevant. Approved branding and user instructions take precedence over generic styling advice. Preserve user-authored quotations and technical artifacts; record unverified states instead of claiming a complete pass.

Check the actual production App at desktop sizes in both themes, including the 1024 × 720 window. The website also needs phone checks. Use the shared source browser lane for iteration and compare intentional changes with the unified model. Before release, inspect the exact installed final App after source/API checks. A source demo, reference screenshot or successful build alone is not installed-App evidence. See `qualitylayer/TESTING.md` for commands and evidence fields.

Managed sessions interrupted by a crash resume their saved native conversation in
the same task or artifact, preserving the current step and human approval state.
Recovery verifies that the previous host is dead and the conversation is not
already active elsewhere. A failed recovery preserves the work and explains how
to resume explicitly; it never loops on a missing socket. Intentional stops and
ordinary shells do not auto-relaunch.

## Website

The website shares the mark, Geist typefaces and meaningful colors with the App. Its production source in `docs/site/` and the lasting Website artifact supply its current pages. Read website measurements from `docs/site/src/styles/minimal.css` and its components; the dense App controls above keep their own scale.

- **Surfaces:** neutral gray page (`#f4f4f4` light, `#0a0a0a` dark), white or dark panels, gray hairlines and a restrained window shadow under product views. The `--mx-*` variables own the website's surface and action palette.
- **Controls and type:** near-square corners, 4px for buttons and small controls, 6px for panels, and 8px for App windows. Primary website actions use the accent blue. Headings use Geist at weight 500. Commands, paths and compact technical metadata use Geist Mono. Use the site's shadcn `Button`, Accordion and Sheet components.
- **Home page, "Quality by design" (Max, 19 October 2026):** the QL mark with "Quality by design" in accent blue opens the hero and the closing panel, above the slogan. Headings on the home page use Geist 800 with tight tracking (hero 42–104px, section headings 34–62px). The three steps sit under the hero as the App's step track: three stations on one line, 80px tiles with a 20px radius, a person mark on Plan and Verify and a "You approve" or "Runs on its own" chip under each line. Beside the walkthrough the line fills as it plays and a station plays its step; on phones a pulse runs along the line (off for reduced motion) and each station opens its step in the tour. The tour, "Three steps, two approvals", gives each step one row: its mark, name, what happens in three short lines and its guide beside the step's page in the App, with a rail in the step's colour; the copy stays in view while the picture scrolls, and below 900px the copy sits above the picture. A one-line card for the pull request closes it. App features use the same borders and selected tints: blue for agent-produced content, amber for human actions. Home-page cards and tiles use 16–20px radii, and the closing panel is a tinted panel (`--ql-panel-tint`). The share image (`docs/site/tools/export-social.mjs`) and the film's poster and thumbnail repeat the lockup and the heavy slogan.
- **Hero walkthrough (Max, 5 November 2026):** beside the hero copy the App plays on its real 2x captures (`docs/site/src/lib/showcase.ts`): a software factory as code, whose drawing grows with two typed lines, then the payments example on it through the three steps to the pull request. The camera holds the code and its drawing together, then the work area without the sidebar; each scene highlights one thing. The stations follow it and play their step; clicking the picture opens the same walkthrough larger in a card with the steps below and Try it yourself. A pause button stays on it; reduced motion shows the picked step at rest; phones keep the still question card. The hero line names one agent after another, each letter fading in under an accent underline; a soft grid sits behind the hero and the Apple, Windows and Linux marks precede "Runs on your computer". Agents sit in one four-column grid under a left-aligned head, like every other section head; Also in the App uses the meaning colours. The README plays the whole walkthrough from the `qualitylayer-media` bucket, under GitHub's 5 MiB limit for hosted images (`docs/site/tools/record-showcase.mjs`).
- **Meaning:** amber marks the person's decisions, blue the agent's work, violet recorded checks and red failures. The numbered workflow and product screenshots retain these colors. Other decoration stays neutral.
- **Story:** lead with visual planning and shared understanding, using the wording in `docs/site/src/lib/product.ts`. The page opens on the local software factory and its YAML, then presents one change from request to pull request: the tour, the plan cards, the workflow graph and Also in the App. It closes with how factories run, the agents, the models, independent review across models, Runs on your computer and the questions. The film opens over solid black. Product close-ups show the real App at reading size; illustrative tasks and people remain examples.
- **Layout:** one vertical story. Hero actions form a compact group on the left: Download and Watch the film, then the Deep dive (once its video is published) and Try the demo, each with an icon. The film is the short introduction; the deep dive is the long video, offered on `/inside` by e-mail. On phones Download and Try the demo keep the full width and the film and the deep dive share one quiet row below them (Max, 6 November 2026). Only “you” in the hero uses the Website human-ink token; the social image matches. Source layout rules and current components decide exact dimensions.
- **Rhythm and Also in the App (Max, 6 November 2026):** every section starts one `--mx-section-gap` below the one before and no hairline closes a section. Also in the App leads with Board, then Home, Artifacts, Memory and Settings; each desktop picture is a crop of its real capture so the interface text stays readable, and Enlarge opens the whole capture. The models are two still, wrapped rows, each name listed once. Each id names one element: the workflow graph section is `#checks`, the tour's Verify step `#verify`.
- **Navigation and installation:** keep the site's shared header and phone Sheet aligned. Download links lead to `/download`; CLI instructions for servers, WSL and containers belong there. `/pricing` shows the two plans, what happens after a year and six questions; the header, the footer and one line under the hero link to it. No other page carries a price card or a purchase prompt.
- **Evidence and motion:** preserve the engineer's supplied quote and anonymous attribution. Public claims require evidence. Respect reduced motion by showing completed product scenes; keyboard operation, focus and WCAG AA contrast apply in both themes. The footer contains navigation and copyright.

The current website component and style files are the source for display sizes, spacing and routes. Historical Claude Design exports and old design-system explorations do not override them. Ordinary review uses QualityLayer's local Artifacts workspace.

## The final approval

Verify asks for one final decision, with no screenshot or outcome confirmation queue. Evidence inspection is optional. Existing genuine attestations remain records; unanswered human-only checks remain unconfirmed. The action stays available with a stopped or absent agent. Updates preserve feedback, scroll and focus; housekeeping does not reopen the gate. Fresh displayed code may be approved with truthful unverified status, while unseen code or scope is never accepted implicitly.

Approve is the default action in the same shared header area as Plan. The page and the Code side are open to read before it; Request changes opens the composer. After the approval the same slot holds one line with what the change still lacks and the one button that goes with it, if any: *Approved. Ready for a pull request.* with Create pull request, *2 changes since your approval* with View the change and Approve change, *Pull request #436 · checks running* with Open on GitHub, *Merged into main* with Start a follow-up. The line truncates before the button does, Mark as merged is in the More menu, and no card repeats it on the page. Create pull request is a separate action whose sheet names the files, the push and the target, and never merges. While a pull request is open its checks and comments are the task's last list. A failed save retains the current review and draft, with retry in place. Completed or archived tasks stay off Home Running even when their retained agent process is open.

## Chat conversation

Chat is a task kind beside Feature, Bugfix and Review. Its page gives the live Agent the full task area, without workflow steps or a task sidebar. Conversation and Terminal in its second row redraw one detached session. Reuse the existing Dock, launch, recovery, permission, attachment, command and session-footer controls; switching views and opening documents preserve the session and draft.

Native task progress sits immediately above the composer in every conversation. A native question replaces that progress row while it waits. Numbered choices, multiple selections and the same message field provide an answer. Claude Code batches the final answers; Codex submits each native question separately. Submitted remains distinct from confirmed. Expiry and rejected sends retain choices and typed text, with Send as a message after expiry and Terminal always reachable. Watching and unsupported sessions explain how to continue.

Saved Chat plans open their exact task documents in the Reader; artifacts keep their artifact viewers. Convert to task asks Feature or Bugfix and carries the request, saved plan, artifacts and changes into Plan without replacing the native session. Running helpers finish or are stopped first. Failed promotion keeps the dialog and selection. The canonical Chat pages and shared conversation fixtures remain the visual authority.
