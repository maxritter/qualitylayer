// Draws the diagrams page's samples ahead of time: the Mermaid bundle (5 MB) is too large to pack
// into an artifact, so each sample is rendered here by the App's Mermaid with the real style
// (src/core/docs/mermaid-style.ts), once per theme, in headless Chrome with Geist loaded, and
// written to diagrams-svgs.js. The 12.9 drawing (MermaidBlock's settings before this change) is
// rendered beside it for comparison.
//   bun artifacts/app/app-model/diagrams.build.ts

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { findChrome, NO_CHROME } from "../../../src/server/render.ts"

const directory = import.meta.dirname
const root = resolve(directory, "../../..")

/** A sample; the App names its kind from the source (diagramKind), as it does in a Plan. */
type Sample = { id: string; title: string; when: string; source: string }

export const SAMPLES: Sample[] = [
  {
    id: "decision",
    title: "A rule and its outcomes",
    when: "A decision with labelled branches, about three exits each.",
    source: `flowchart TD
  start["Plan written"] --> risky{"Risk factor named?"}
  risky -->|yes| review["The other agent reviews"]:::focal
  risky -->|no| trust{"Trust boundary named?"}
  review --> trust
  trust -->|yes| sec["Security review runs"]:::focal
  trust -->|no| gate["Plan gate"]
  sec --> gate`,
  },
  {
    id: "systems",
    title: "Systems outside the code",
    when: "Places and services in groups, each titled in its corner. Code itself is a change map.",
    source: `flowchart TB
  subgraph mac["Your computer"]
    app["App<br/>browser page"]
    server["Local server<br/>qualitylayer"]
  end
  subgraph cloud["Team backend"]
    api["Team API<br/>hosted"]:::focal
    db[("Database<br/>Postgres")]
  end
  app -->|HTTP| server
  server -->|encrypted copy| api
  api -->|stores| db`,
  },
  {
    id: "marks",
    title: "What changes, marked",
    when: "A before-and-after outside the code: new, changed, removed and risk marks.",
    source: `flowchart LR
  cli["CLI<br/>plan export"] --> exporter["Exporter<br/>pictures for the folder"]:::changed
  exporter --> shared["Shared style<br/>one configuration"]:::new
  exporter --> chrome["Chrome<br/>draws PNGs"]:::risk
  exporter -.-> theme["Default theme"]:::removed`,
  },
  {
    id: "sequence",
    title: "Who talks to whom, in order",
    when: "Order over time, and who does what. About five participants; no marks, the messages say it.",
    source: `sequenceDiagram
  actor P as Person
  participant A as Agent
  participant Q as QualityLayer
  P->>A: asks for a change
  A->>Q: submits the Plan
  alt Plan passes its checks
    Q->>P: shows the Plan
    P->>Q: approves
    Q-->>A: build starts
  else refused
    Q-->>A: what to fix
  end`,
  },
  {
    id: "state",
    title: "What it can be and what moves it",
    when: "One subject's lifecycle. Every transition labelled.",
    source: `stateDiagram-v2
  [*] --> Draft
  Draft --> Checked: plan draft
  Checked --> Draft: refused
  Checked --> Approved:::focal: you approve
  Approved --> Amended: visible amendment
  Amended --> Approved: you approve again
  Approved --> [*]: built`,
  },
  {
    id: "data",
    title: "The records and how they relate",
    when: "Stored data with keys and cardinality. About eight entities; a new table marked new.",
    source: `erDiagram
  TASK:::focal ||--|{ STEP_DOCUMENT : has
  TASK ||--o{ ARTIFACT : shows
  TASK ||--o{ APPROVAL:::new : records
  TASK {
    string id PK
    string stage
  }
  STEP_DOCUMENT {
    string name PK
    string state
  }
  APPROVAL {
    string kind
    string revision
  }
  ARTIFACT {
    string path PK
  }`,
  },
  {
    id: "class",
    title: "The types and how they relate",
    when: "Code types, only with inheritance or operations that matter; a changed class marked changed.",
    source: `classDiagram
  class Renderer {
    <<interface>>
    draw(source, theme) Svg
  }
  class MermaidRenderer:::focal {
    draw(source, theme) Svg
  }
  class Exporter:::changed {
    picture(ref) Png
  }
  Renderer <|.. MermaidRenderer
  Exporter --> Renderer : uses`,
  },
  {
    id: "choice",
    title: "A choice in a question",
    when: "Grade 3 choices: one small diagram per option, at most six nodes.",
    source: `flowchart LR
  plan["Plan"] --> shared["One shared style"]:::focal
  shared --> app["App"]
  shared --> copy["Copy formatted"]
  shared --> exp["plan export"]`,
  },
]

/** MermaidBlock's settings in 12.9, with the palette's values, for the comparison only. */
function before(theme: "light" | "dark") {
  const t =
    theme === "light"
      ? { bg: "#fafafa", surface: "#ffffff", s2: "#f2f2f2", text: "#171717", muted: "#4d4d4d", strong: "#a8a8a8", soft: "rgb(32 118 197 / 8%)", amber: "#9d6607" }
      : { bg: "#000000", surface: "#0a0a0a", s2: "#1a1a1a", text: "#ededed", muted: "#a1a1a1", strong: "#737373", soft: "rgb(93 163 229 / 10%)", amber: "#f7b23b" }
  return {
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    fontFamily: "Geist, system-ui, sans-serif",
    htmlLabels: false,
    flowchart: { useMaxWidth: false, htmlLabels: false },
    sequence: { useMaxWidth: false, mirrorActors: false, wrap: true, width: 120, height: 36, actorMargin: 30, boxMargin: 6, messageMargin: 24, actorFontSize: 13, messageFontSize: 13, noteFontSize: 13 },
    themeVariables: { fontSize: "14px", background: t.bg, primaryColor: t.surface, primaryTextColor: t.text, primaryBorderColor: t.strong, lineColor: t.muted, secondaryColor: t.s2, tertiaryColor: t.bg, noteBkgColor: t.s2, noteTextColor: t.text, edgeLabelBackground: t.bg },
    themeCSS: [
      ".edgeLabel rect, .edgeLabel .label rect { opacity: 1 !important; }",
      ".new > rect, .new > path, .new > polygon, .new > circle, .new rect.basic { stroke-dasharray: 5 3 !important; stroke-width: 2px !important; }",
      `.changed > rect, .changed > path, .changed > polygon, .changed > circle, .changed rect.basic { stroke-width: 2px !important; fill: ${t.soft} !important; }`,
      ".removed { opacity: .65; } .removed text, .removed .nodeLabel { text-decoration: line-through; }",
      `.risk > rect, .risk > path, .risk > polygon, .risk > circle, .risk rect.basic { stroke: ${t.amber} !important; stroke-width: 3px !important; }`,
    ].join("\n"),
  }
}

// The 12.9 side is drawn by the Mermaid 12.9 shipped (12.0.0), read from a checkout that still has
// it (QL_BEFORE_ROOT, by default the main checkout beside this worktree); without one, by this one.
const beforeRoot = process.env.QL_BEFORE_ROOT ?? resolve(root, "../../qualitylayer/qualitylayer")
let beforeMermaid = Bun.resolveSync("mermaid", root)
try {
  beforeMermaid = Bun.resolveSync("mermaid", beforeRoot)
} catch {}
const versionOf = async (entryFile: string) =>
  JSON.parse(await readFile(join(entryFile.slice(0, entryFile.lastIndexOf("/node_modules/mermaid/") + "/node_modules/mermaid/".length), "package.json"), "utf8")).version as string

const work = await mkdtemp(join(tmpdir(), "ql-diagrams-"))
try {
  const entry = join(work, "entry.ts")
  await writeFile(
    entry,
    `import mermaid from ${JSON.stringify(Bun.resolveSync("mermaid", root))}
import mermaidBefore from ${JSON.stringify(beforeMermaid)}
import { mermaidConfig } from ${JSON.stringify(join(root, "src/core/docs/mermaid-style.ts"))}
const samples = ${JSON.stringify(SAMPLES)}
const before = ${JSON.stringify({ light: before("light"), dark: before("dark") })}
const out: Record<string, Record<string, string>> = {}
;(async () => {
  await document.fonts.ready
  for (const s of samples) {
    out[s.id] = {}
    for (const theme of ["light", "dark"] as const) {
      for (const [key, config] of [[theme, mermaidConfig(theme)], ["before-" + theme, before[theme]]] as const) {
        const engine = key.startsWith("before-") ? mermaidBefore : mermaid
        engine.initialize(config as never)
        try {
          const { svg } = await engine.render("d-" + s.id + "-" + key, s.source)
          out[s.id][key] = svg
        } catch (error) {
          out[s.id][key] = "ERROR: " + String((error as Error)?.message ?? error)
        }
      }
    }
  }
  const node = document.createElement("script")
  node.type = "application/json"
  node.id = "out"
  node.textContent = JSON.stringify(out).replaceAll("<", "\\\\u003c")
  document.body.append(node)
})()
`,
  )
  const built = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"' } })
  if (!built.success) throw new Error(built.logs.join("\n"))
  const script = (await built.outputs[0]?.text()) ?? ""
  // The face the App ships (src/ui/fonts/geist-latin.woff2): measured with it here, embedded on export.
  const geist = (await readFile(join(root, "src/ui/fonts/geist-latin.woff2"))).toString("base64")
  const page = join(work, "render.html")
  await writeFile(
    page,
    `<!doctype html><meta charset="utf-8"><style>@font-face{font-family:Geist;src:url(data:font/woff2;base64,${geist}) format("woff2");font-weight:100 900}body{font-family:Geist}</style><body><span style="font-weight:600">Geist</span><span>Geist</span><script>${script.replaceAll("</script", "<\\/script")}</script></body>`,
  )
  const chrome = findChrome((name) => process.env[name])
  if (chrome === null) throw new Error(NO_CHROME)
  const proc = Bun.spawn([chrome, "--headless=new", "--disable-gpu", "--virtual-time-budget=60000", `--user-data-dir=${join(work, "profile")}`, "--dump-dom", `file://${page}`], { stdout: "pipe", stderr: "ignore" })
  const dom = await new Response(proc.stdout).text()
  await proc.exited
  const json = /<script type="application\/json" id="out">([\s\S]*?)<\/script>/.exec(dom)?.[1]
  if (json === undefined) throw new Error("Chrome returned no drawings")
  const drawings = JSON.parse(json) as Record<string, Record<string, string>>
  const failed = Object.entries(drawings).flatMap(([id, d]) => Object.entries(d).filter(([, svg]) => svg.startsWith("ERROR")).map(([k, svg]) => `${id}/${k}: ${svg}`))
  if (failed.length > 0) throw new Error(failed.join("\n"))
  const mermaidVersion = JSON.parse(await readFile(join(root, "node_modules/mermaid/package.json"), "utf8")).version
  const data = `window.QL_DIAGRAMS = ${JSON.stringify({ mermaid: mermaidVersion, beforeMermaid: await versionOf(beforeMermaid), samples: SAMPLES, drawings, font: geist })};`

  // The page: the production MermaidBlock with a fixture renderer, and the App's built stylesheet.
  const page2 = await Bun.build({
    entrypoints: [join(directory, "diagrams.tsx")],
    target: "browser",
    format: "iife",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
  })
  if (!page2.success) throw new Error(page2.logs.join("\n"))
  const js = page2.outputs.find((o) => o.path.endsWith(".js"))
  if (js === undefined) throw new Error("the diagrams page produced no script")
  const appCss = Bun.file(join(root, "src/server/ui/app.css.bundle"))
  if (!(await appCss.exists())) throw new Error("build the App's stylesheet first: bun run build --ui")

  // One file, gzipped: the App's whole
  // stylesheet and 32 drawings would otherwise take about 2.5 MB of the model's shared pack.
  const packed = (text: string) => Buffer.from(Bun.gzipSync(text)).toString("base64")
  const parts = { css: await appCss.text(), data, page: await js.text() }
  const loader = `// Generated by diagrams.build.ts with Mermaid ${mermaidVersion}; do not edit.
void(async()=>{const decode=async encoded=>new Response(new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("gzip"))).text();const run=text=>{const script=document.createElement("script");script.textContent=text;try{document.body.append(script)}finally{script.remove()}};const style=document.createElement("style");style.textContent=await decode(${JSON.stringify(packed(parts.css))});document.head.append(style);run(await decode(${JSON.stringify(packed(parts.data))}));document.getElementById("mermaid-version").textContent=window.QL_DIAGRAMS.mermaid;run(await decode(${JSON.stringify(packed(parts.page))}))})();
`
  await writeFile(join(directory, "diagrams.js"), loader)
  for (const old of ["diagrams-svgs.js", "diagrams.bundle.js", "diagrams.production.css"])
    await rm(join(directory, old), { force: true })
  console.log(
    `diagrams.js: ${SAMPLES.length} samples, Mermaid ${mermaidVersion}, 12.9 side with Mermaid ${await versionOf(beforeMermaid)}, ${Math.round(loader.length / 1024)} KB`,
  )
} finally {
  await rm(work, { recursive: true, force: true })
}
