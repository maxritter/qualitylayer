// The whole factory: who works in it, and every stage with what can be set there, on one page.
import { ArrowUpRightIcon, ChevronRightIcon, FolderIcon } from "lucide-react"
import { useContext } from "react"
import type { FactoryRunRow, FactoryStageDef } from "../../../factory-contracts.ts"
import { plural } from "../factory-format.ts"
import { iconByName, surfaceIcon, surfaceTone } from "../factory-icons.ts"
import { FactoryPagesContext } from "../factory-pages.ts"
import { computeTelemetryStrip } from "../run-telemetry.ts"
import { Who } from "./PanelAgents.tsx"
import { Setting } from "./PanelSetting.tsx"
import { RunsRow } from "./PanelStage.tsx"
import type { PanelModel } from "./panel-model.ts"
import { asksPerson, stageLists, stageRows, stagesOf, wholeRows } from "./panel-rows.ts"
import { needs } from "./stage-blocks.ts"

export function StageIcon({ stage, size = 14 }: { stage: FactoryStageDef; size?: number }) {
  const Icon = iconByName(stage.icon, surfaceIcon(stage.surface))
  return (
    <span className="fac-bp-ic fac-pan-ic" data-tone={surfaceTone(stage.surface)}>
      <Icon size={size} aria-hidden="true" />
    </span>
  )
}

const COUNTED: Readonly<Record<string, string>> = { Checks: "check", Reviews: "review" }

/** What a stage has that is not a choice, in a few words; what it needs from the person comes first. */
function useGist(model: PanelModel, stage: FactoryStageDef): { words: string; mark: boolean } {
  const pages = useContext(FactoryPagesContext)
  const { spec, components } = model
  const lists = stageLists(spec, stage, pages?.page(stage.id)?.from === "factory")
  // A block used twice asks once.
  const asks = needs({ title: "", blocks: lists.flatMap(({ blocks }) => blocks) }, components)
  if (asks) return { words: asks, mark: true }
  const { approval } = stageRows(spec, stage.id)
  const counts = lists
    .filter(({ title }) => title !== "Page")
    .map(({ title, blocks }) => plural(blocks.length, COUNTED[title] ?? "block"))
  const words = [...(!approval && asksPerson(stage) ? ["asks you"] : []), ...counts].join(", ")
  return { words, mark: false }
}

function StageBlock({ model, stage }: { model: PanelModel; stage: FactoryStageDef }) {
  const { approval, session, checks } = stageRows(model.spec, stage.id)
  const rows = [approval, session, ...checks].filter((row) => row !== undefined)
  const { words, mark } = useGist(model, stage)
  return (
    <section className="fac-pan-group" aria-label={stage.displayName}>
      <button type="button" className="fac-pan-stage" onClick={() => model.onStage(stage.id)}>
        <StageIcon stage={stage} size={13} />
        <b>{stage.displayName}</b>
        <span className="fac-pan-words" data-mark={mark}>
          {words}
        </span>
        <ChevronRightIcon size={14} aria-hidden="true" />
      </button>
      {rows.length > 0 ? (
        <div className="fac-pan-rows">
          {rows.map((row) => (
            <Setting key={row.id} row={row} model={model} />
          ))}
        </div>
      ) : null}
    </section>
  )
}

/** A factory of one's own is files in a folder: Definition shows them. */
function Files({ model }: { model: PanelModel }) {
  const { relDir, extendsRef } = model.spec
  if (model.kind !== "own" || !relDir) return null
  return (
    <button
      type="button"
      className="fac-pan-link"
      title="Open its files in Definition"
      onClick={() => model.onFile("factory.yaml")}
    >
      <span className="fac-pan-name">
        <FolderIcon size={15} aria-hidden="true" />
        <span>Files</span>
      </span>
      <span className="fac-pan-words" title={relDir}>
        {extendsRef ? `Builds on ${extendsRef}` : relDir.split("/").slice(-2).join("/")}
      </span>
      <ArrowUpRightIcon size={13} aria-hidden="true" />
    </button>
  )
}

function runWords(runs: readonly FactoryRunRow[]): string {
  if (runs.length === 0) return "None yet"
  const usual = computeTelemetryStrip(runs)?.medianDuration
  return [plural(runs.length, "run"), ...(usual && usual !== "—" ? [`usually ${usual}`] : [])].join(
    " · ",
  )
}

export function PanelWhole({ model, onSaved }: { model: PanelModel; onSaved: () => void }) {
  const { spec, preview } = model
  return (
    <>
      {spec.description || preview ? (
        <p className="fac-pan-about">
          {[spec.description, preview ? `Preview: ${preview}` : ""].filter(Boolean).join(" ")}
        </p>
      ) : null}
      <Who model={model} stage={null} onSaved={onSaved} />
      <section className="fac-pan-group" aria-label="For every stage">
        {wholeRows(spec).map((row) => (
          <Setting key={row.id} row={row} model={model} />
        ))}
      </section>
      {stagesOf(spec).map((stage) => (
        <StageBlock key={stage.id} model={model} stage={stage} />
      ))}
      <section className="fac-pan-group" aria-label="Files and runs">
        <Files model={model} />
        <RunsRow words={runWords(model.runs)} onOpen={() => model.onRuns()} />
      </section>
    </>
  )
}
