// The diagrams page: every kind of diagram a Plan uses, drawn by the App's own MermaidBlock with its
// Mermaid, and beside it the picture Copy formatted and `plan export` take along.

import "../../../src/ui/globals.css"
import { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { geistFromStylesheet, withEmbeddedFont } from "../../../src/core/docs/mermaid-style.ts"
import {
  kindCaption,
  loadMermaidFrom,
  MermaidBlock,
  renderWithMermaid,
  usePageTheme,
} from "../../../src/ui/reader/MermaidBlock.tsx"

loadMermaidFrom(() => import("mermaid"))

/** A sample; the App names its kind from the source (diagramKind), as it does in a Plan. */
type Sample = { id: string; title: string; when: string; source: string }

const SAMPLES: Sample[] = [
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

/** Geist from the page's stylesheet, embedded in the exported picture as the export does. */
const geist = () =>
  geistFromStylesheet([...document.querySelectorAll("style")].map((s) => s.textContent).join("\n"))

function Exported({ sample }: { sample: Sample }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    void renderWithMermaid(`export-${sample.id}`, sample.source, "light").then((svg) =>
      setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(withEmbeddedFont(svg, geist() ?? ""))}`),
    )
  }, [sample])
  return (
    <figure className="dg-export">
      {src === undefined ? null : <img src={src} alt="The exported picture, drawn light" />}
    </figure>
  )
}

function SampleView({ sample, theme }: { sample: Sample; theme: string }) {
  return (
    <section id={sample.id} data-screen-label={sample.title}>
      <h2>
        {sample.title} <span className="dg-kind">{kindCaption(sample.source).word}</span>
      </h2>
      <p>{sample.when}</p>
      <div className="dg-pair">
        <div className="dg-col">
          <h3>In the App</h3>
          <MermaidBlock source={sample.source} theme={theme} />
        </div>
        <div className="dg-col">
          <h3>Copy formatted and plan export</h3>
          <Exported sample={sample} />
        </div>
      </div>
      <details className="dg-source">
        <summary>The Markdown the agent writes (GitHub, Jira and Linear receive this)</summary>
        <pre>
          <code>{`\`\`\`mermaid\n${sample.source}\n\`\`\``}</code>
        </pre>
      </details>
    </section>
  )
}

function Choice({ theme }: { theme: string }) {
  const sample = SAMPLES.find((s) => s.id === "choice")
  if (sample === undefined) return null
  return (
    <section id="choice-thumb" data-screen-label="A choice's thumbnail">
      <h2>
        A choice's thumbnail <span className="dg-kind">Question</span>
      </h2>
      <p>The same drawing as a grade 3 choice shows it: one fixed frame, fitted whole, Enlarge opens it.</p>
      <div className="dg-thumb">
        <MermaidBlock source={sample.source} theme={theme} enlarge />
      </div>
    </section>
  )
}

function Page() {
  const theme = usePageTheme()
  // The sections exist only once React has drawn them: a link to one (#sequence) is followed then.
  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1))
    if (id !== "") document.getElementById(id)?.scrollIntoView({ block: "start" })
  }, [])
  // `?only=<id>` draws one sample alone, for a focused review or a capture.
  const only = new URLSearchParams(location.search).get("only")
  return (
    <>
      {SAMPLES
        .filter((sample) => only === null || sample.id === only)
        .map((sample) => (
          <SampleView key={sample.id} sample={sample} theme={theme} />
        ))}
      {only === null || only === "choice-thumb" ? <Choice theme={theme} /> : null}
    </>
  )
}

const mount = document.getElementById("samples")
if (mount !== null) createRoot(mount).render(<Page />)
