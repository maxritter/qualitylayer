// The Cockpit SPA, embedded at build time. `bun run build:ui` writes the
// bundles next to this file (they are build output, never committed). They ride
// in the binary as files, not string literals: parsing 5 MB of script on every
// start would slow each command, the status line above all.

import cssPath from "./ui/app.css.bundle" with { type: "file" }
import jsPath from "./ui/app.js.bundle" with { type: "file" }
import diffsPath from "./ui/diffs.js.bundle" with { type: "file" }
import diffsWorkerPath from "./ui/diffs-worker.js.bundle" with { type: "file" }
import documentExportPath from "./ui/document-export.js.bundle" with { type: "file" }
import fragmentsPath from "./ui/fragments.js.bundle" with { type: "file" }
import geistBoldPath from "./ui/GeistMono-Bold.woff2.bundle" with { type: "file" }
import geistRegularPath from "./ui/GeistMono-Regular.woff2.bundle" with { type: "file" }
import nerdPath from "./ui/JetBrainsMonoNerdFontMono-Regular.woff2.bundle" with { type: "file" }
import mermaidPath from "./ui/mermaid.js.bundle" with { type: "file" }
import emojiPath from "./ui/NotoEmoji.woff2.bundle" with { type: "file" }
import mathPath from "./ui/NotoSansMath.woff2.bundle" with { type: "file" }
import symbolsPath from "./ui/NotoSansSymbols.woff2.bundle" with { type: "file" }
import symbols2Path from "./ui/NotoSansSymbols2.woff2.bundle" with { type: "file" }
import reactRuntimePath from "./ui/react-runtime.js.bundle" with { type: "file" }
import terminalPath from "./ui/terminal.js.bundle" with { type: "file" }
import tourPath from "./ui/tour.js.bundle" with { type: "file" }

export const UI_JS_PATH: string = jsPath
export const UI_CSS_PATH: string = cssPath
/** Mermaid, fetched by the page the first time it draws a diagram. */
export const UI_MERMAID_PATH: string = mermaidPath
/** Prepares a Plan or a Review for `plan export` and `verify export`, on a page of its own. */
export const UI_DOCUMENT_EXPORT_PATH: string = documentExportPath
/** The HTML and CSS parsers for wireframes, panels and shared artboards, fetched once the page has started. */
export const UI_FRAGMENTS_PATH: string = fragmentsPath
/** The tour and its example task, fetched by the page only when someone asks for the tour. */
export const UI_TOUR_PATH: string = tourPath
export const UI_TERMINAL_PATH: string = terminalPath
/** The Review workspace's diff viewer and its colouring worker, fetched when the workspace opens. */
export const UI_DIFFS_PATH: string = diffsPath
export const UI_DIFFS_WORKER_PATH: string = diffsWorkerPath
/** React and ReactDOM as globals, put into a packed folder artifact's page when a script needs them. */
export const UI_REACT_RUNTIME_PATH: string = reactRuntimePath
export const UI_TERMINAL_FONTS = new Map<string, string>([
  ["GeistMono-Regular.woff2", geistRegularPath],
  ["GeistMono-Bold.woff2", geistBoldPath],
  ["JetBrainsMonoNerdFontMono-Regular.woff2", nerdPath],
  ["NotoSansSymbols2.woff2", symbols2Path],
  ["NotoSansSymbols.woff2", symbolsPath],
  ["NotoSansMath.woff2", mathPath],
  ["NotoEmoji.woff2", emojiPath],
])
