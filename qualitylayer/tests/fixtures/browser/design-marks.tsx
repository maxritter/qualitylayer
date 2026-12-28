// A design artifact in the App's layout (task list, viewer, artifact sidebar), with the real quick
// field: the screen's pointing marks and its one-row header, checked in a real browser.
import { useState } from "react"
import { createRoot } from "react-dom/client"
import { coreCatalogMap } from "../../../src/core/design/catalog.ts"
import type { DesignModel } from "../../../src/core/design/schema.ts"
import { designArtifactMark } from "../../../src/ui/artifacts/artifact-context.ts"
import { DesignArtifactView } from "../../../src/ui/design/DesignArtifactView.tsx"
import type { DesignPlaces } from "../../../src/ui/design/use-design-selection.ts"
import { QuickAskHost } from "../../../src/ui/quick-ask/QuickAsk.tsx"
import { closeQuickAsk, openQuickAsk, type QuickAskMark } from "../../../src/ui/quick-ask/store.ts"

const card = (id: string, title: string, description: string) => ({
  id,
  componentId: "cmp_card",
  props: { title, description },
})

const model: DesignModel = {
  tokens: { radius: 8, spacing: 4 },
  fixtures: {},
  components: coreCatalogMap(),
  screens: {
    scr_master: {
      id: "scr_master",
      name: "Stays frame",
      master: true,
      root: {
        id: "m_root",
        kind: "stack",
        children: [
          {
            id: "m_bar",
            kind: "row",
            children: [
              { id: "m_head", componentId: "cmp_text", props: { text: "Stays", size: "lg" } },
              {
                id: "m_nav",
                componentId: "cmp_nav_menu",
                props: { items: "Explore, Wishlists, Trips", active: "Explore" },
              },
            ],
          },
          { id: "m_area", componentId: "cmp_area", props: { name: "content" } },
        ],
      },
    },
    scr_results: {
      id: "scr_results",
      name: "1.1 Search results",
      masterId: "scr_master",
      root: {
        id: "r_root",
        kind: "stack",
        children: [
          {
            id: "r_search",
            componentId: "cmp_input",
            props: { label: "Where", value: "Portugal · 14–18 May · 2 guests" },
          },
          {
            id: "r_cards",
            kind: "grid",
            children: [
              card("r_card_1", "Lisbon · Alfama loft", "€620 total · 4 nights"),
              card("r_card_2", "Porto · Ribeira flat", "€540 total · 4 nights"),
              card("r_card_3", "Sintra · Garden villa", "€710 total · 4 nights"),
            ],
          },
          {
            id: "r_more",
            componentId: "cmp_button",
            props: { label: "Show 86 stays", variant: "default" },
          },
        ],
      },
      variants: [
        {
          id: "var_empty",
          name: "No stays",
          root: {
            id: "r_root_empty",
            kind: "stack",
            children: [
              { id: "r_empty", componentId: "cmp_text", props: { text: "No stays match" } },
            ],
          },
        },
      ],
    },
    scr_detail: {
      id: "scr_detail",
      name: "1.2 Listing detail",
      masterId: "scr_master",
      root: {
        id: "d_root",
        kind: "stack",
        children: [card("d_card", "Lisbon · Alfama loft", "Sleeps 4 · €155 a night")],
      },
    },
  },
  flows: {},
}

const target = {
  kind: "artifact" as const,
  endpointScope: "http://127.0.0.1",
  project: "stays",
  scope: "project" as const,
  id: "stays",
  file: ".qualitylayer/artifacts/stays-app/design.json",
}

declare global {
  interface Window {
    designFixture: {
      places: () => DesignPlaces | null
      sent: string[]
      revise(): void
    }
  }
}

let latest: DesignPlaces | null = null
let shown: QuickAskMark | null = null
const sent: string[] = []

function Fixture() {
  const [rail, setRail] = useState(true)
  const [revision, setRevision] = useState(model)
  window.designFixture = {
    places: () => latest,
    sent,
    // The agent's revision landing: the viewer gets a new model.
    revise: () => setRevision({ ...model }),
  }
  return (
    <div style={{ display: "flex", height: "100vh", background: "var(--ql-bg)" }}>
      <nav
        aria-label="Task list"
        style={{
          width: 232,
          flex: "none",
          borderRight: "1px solid var(--ql-line)",
          background: "var(--ql-bg-sunken)",
        }}
      />
      <main style={{ display: "flex", flex: 1, minWidth: 0 }}>
        <DesignArtifactView
          projectId="stays"
          artifactName="stays-app"
          title="Stays"
          initialModel={revision}
          back={{ label: "Product", onClick: () => {} }}
          panel={{
            open: rail,
            onToggle: () => setRail((open) => !open),
            agent: null,
            name: "",
            state: "nobody",
          }}
          onPlaces={(selection) => {
            latest = selection
            const mark = selection
              ? designArtifactMark({
                  api: { artifactContext: async () => ({ revision: "rev1" }) },
                  target,
                  title: "Stays",
                  file: target.file,
                  selection,
                })
              : null
            if (mark && selection) {
              // As the viewer's host wires it: the field's send turns the places into pins.
              shown = {
                ...mark,
                ...(selection.sending ? { onSending: selection.sending } : {}),
                ...(selection.settled ? { onSettled: selection.settled } : {}),
              }
              openQuickAsk(shown)
            } else if (shown) {
              const was = shown
              shown = null
              closeQuickAsk(was)
            }
          }}
        />
      </main>
      {rail ? (
        <aside
          aria-label="Artifact sidebar"
          style={{
            width: 320,
            flex: "none",
            borderLeft: "1px solid var(--ql-line)",
            background: "var(--ql-bg)",
          }}
        />
      ) : null}
      <QuickAskHost
        task="design-fixture"
        agentName="Claude Code"
        deliver={async (draft) => {
          sent.push(draft.text)
          return { status: "delivered", where: "conversation" }
        }}
      />
    </div>
  )
}

const root = document.getElementById("root")
if (root) createRoot(root).render(<Fixture />)
