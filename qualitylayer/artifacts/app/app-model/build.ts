// Bundles the App itself for the pages that show the real App: `bun run app:model` from qualitylayer/, after a
// checkout and after an App change. Every `<name>.bundle.js` and stylesheet it writes is ignored by git.
import { join, resolve } from "node:path"
import type { BunPlugin } from "bun"
import { inlineFonts, writeIfChanged } from "../../../scripts/ui-assets.ts"
import { uiPlugins } from "../../../scripts/ui-plugins.ts"
import { TERMINAL_FONTS, terminalFontSource } from "../../../src/ui/agent-window/fonts.ts"

const folder = import.meta.dirname
const root = resolve(folder, "../../..")

const base64 = async (path: string) =>
  Buffer.from(await Bun.file(path).arrayBuffer()).toString("base64")

/** Modules a page imports that exist only here: the terminal's fonts and a picture, and stand-ins for hooks. */
const virtual = (name: string, filter: RegExp, contents: string, importer?: string): BunPlugin => ({
  name,
  setup(build) {
    build.onResolve({ filter }, (args) =>
      importer === undefined || args.importer === importer ? { path: name, namespace: name } : undefined,
    )
    build.onLoad({ filter: /.*/, namespace: name }, () => ({ contents, loader: "js", resolveDir: root }))
  },
})

const picture = join(root, "../docs/site/public/product/plan-light.webp")
const terminalFonts = Object.fromEntries(
  await Promise.all(
    TERMINAL_FONTS.map(async (font) => [
      `/terminal-fonts/${font.file}`,
      await base64(join(root, terminalFontSource(font))),
    ]),
  ),
)
const terminalModules = [
  virtual(
    "terminal-preview-fonts",
    /^terminal-preview-fonts$/,
    `export default ${JSON.stringify(terminalFonts)}`,
  ),
  virtual(
    "terminal-preview-images",
    /^terminal-preview-images$/,
    `export default ${JSON.stringify({ bytes: Bun.file(picture).size, url: `data:image/webp;base64,${await base64(picture)}` })}`,
  ),
]

// The status panel is the App's own; only what reaches a session, the layout or a report is a stand-in.
const statusHooks = virtual(
  "status-fixture",
  /(run-context[.]tsx|agent-window\/layout[.]tsx|runs-api[.]ts|ReportThis[.]tsx)$/,
  `
import {createElement} from "react";
const action=detail=>window.dispatchEvent(new CustomEvent('ql:status-preview-action',{detail}));
export const useOptionalRuns=()=>({runs:window.QL_STATUS_RUNS??[],select:id=>action('Open '+id+' terminal — simulated')});
export const useTerminalLayout=()=>({setPanel:()=>{},openRun:id=>action('Open '+id+' retained App terminal — simulated')});
export const runTaskId=run=>run.task;
export const cancelLimitResume=async id=>action('Cancel '+id+' resume — simulated');
export const ReportThis=()=>createElement('button',{type:'button',className:'q-link',onClick:()=>action('Report this — existing report form, simulated')},'Report this');
`,
  join(root, "src/ui/shell/StatusPanel.tsx"),
)

const shared = uiPlugins(root).plugins

/** `<name>.tsx` with its styles. A script is stored compressed: an artifact file may hold 10 MiB and the App is larger. */
async function bundle(name: string, css: string, own: BunPlugin[] = []) {
  const built = await Bun.build({
    entrypoints: [join(folder, `${name}.tsx`)],
    target: "browser",
    format: "iife",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [...own, ...shared],
  })
  if (!built.success) throw new AggregateError(built.logs, `${name}.tsx does not build`)
  const script = built.outputs.find((file) => file.path.endsWith(".js"))
  const style = built.outputs.find((file) => file.path.endsWith(".css"))
  if (!script || !style) throw new Error(`${name}.tsx gave no script or no stylesheet`)
  const packed = Buffer.from(Bun.gzipSync(await script.text(), { level: 9 })).toString("base64")
  await writeIfChanged(join(folder, css), await inlineFonts(root, await style.text()))
  await writeIfChanged(
    join(folder, `${name}.bundle.js`),
    `void (async () => {
  const bytes = Uint8Array.from(atob("${packed}"), (char) => char.charCodeAt(0))
  const script = document.createElement("script")
  script.textContent = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
  document.body.append(script)
})()
`,
  )
  console.log(`${name}.bundle.js  ${(packed.length / 1024 / 1024).toFixed(1)} MB`)
}

await bundle("current-demo", "current-demo.css")
await bundle("settings-usage", "settings-usage.bundle.css")
await bundle("diagrams", "diagrams.bundle.css")
await bundle("agent-status", "agent-status.bundle.css", [statusHooks])
await bundle("terminal-images", "terminal-images.bundle.css", terminalModules)
