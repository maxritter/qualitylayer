import { useState } from "react"
import type { DesignModel, DesignOp } from "../../core/design/schema.ts"
import { DesignRenderer } from "../design/DesignRenderer.tsx"
import {
  buildDraft,
  draftChange,
  editableScreens,
  type KitContext,
  type KitDraft,
  type KitInsert,
  radiusChanged,
  saveNotice,
  undoNotice,
  useRunner,
  useTargetModel,
  withInstance,
} from "./component-kit-draft.ts"

export function useKitDraft(context: KitContext) {
  const { project, artifact, client, onSavedModel } = context
  const [screenId, setScreen] = useState("")
  const [targetName, chooseTarget] = useState(artifact ?? "")
  const [targets, setTargets] = useState<{ name: string; title: string }[]>([])
  const [choosingTarget, setChoosingTarget] = useState(false)
  const [radius, setRadius] = useState<number>()
  const [draft, setDraft] = useState<KitDraft>()
  const [undo, setUndo] = useState<{ ops: DesignOp[]; revision: string; artifact: string }>()
  const { busy, error, setError, run } = useRunner()
  const [notice, setNotice] = useState("")
  const [targetModel, setTargetModel] = useTargetModel(context, targetName, setError)
  const draftScreens = editableScreens(targetModel)
  const sharedRadiusChanged = radiusChanged(radius, draft, targetModel)
  function saved(name: string, next: DesignModel) {
    setTargetModel(next)
    if (name === artifact) onSavedModel?.(next)
  }
  async function prepare(insert: KitInsert) {
    if (!screenId || !targetName) return
    setDraft(await buildDraft(client, project, targetName, screenId, insert))
  }
  async function save() {
    const original = draft?.draft.model.screens[draft.screenId]
    if (!draft || !original) return
    const { ops, inverse } = draftChange(draft, original, sharedRadiusChanged ? radius : undefined)
    const result = await client.applyDesignOps(project, draft.artifact, ops, draft.draft.revision)
    setUndo({ ops: inverse, revision: result.revision, artifact: draft.artifact })
    saved(draft.artifact, result.model)
    setNotice(saveNotice(sharedRadiusChanged))
    setDraft(undefined)
  }
  async function revert() {
    if (!undo) return
    const result = await client.applyDesignOps(project, undo.artifact, undo.ops, undo.revision)
    saved(undo.artifact, result.model)
    setUndo(undefined)
    setRadius(undefined)
    setNotice(undoNotice(undo.ops))
  }
  async function listTargets() {
    setTargets((await client.listDesigns?.(project)) ?? [])
    setChoosingTarget(true)
  }
  function chooseDestination(name: string) {
    chooseTarget(name)
    setTargetModel(undefined)
    setScreen("")
    setDraft(undefined)
    setUndo(undefined)
  }
  return {
    canList: Boolean(client.listDesigns),
    screenId,
    setScreen,
    targetName,
    targets,
    targetModel,
    choosingTarget,
    radius,
    setRadius,
    draft,
    setDraft,
    undo,
    error,
    busy,
    notice,
    draftScreens,
    sharedRadiusChanged,
    run,
    prepare,
    save,
    revert,
    listTargets,
    chooseDestination,
  }
}

type Kit = ReturnType<typeof useKitDraft>

function KitDestination({ kit }: { kit: Kit }) {
  return (
    <label>
      Destination design{" "}
      <select
        value={kit.targetName}
        disabled={kit.busy}
        onChange={(event) => kit.chooseDestination(event.target.value)}
      >
        <option value="">Choose a design</option>
        {kit.targets.map((target) => (
          <option value={target.name} key={target.name}>
            {target.title}
          </option>
        ))}
      </select>
    </label>
  )
}

function KitTargetOptions({ kit }: { kit: Kit }) {
  return (
    <div className="ql-prod-kit-options">
      <label>
        Screen{" "}
        <select
          aria-label="Screen"
          disabled={kit.busy}
          value={kit.screenId}
          onChange={(event) => {
            kit.setScreen(event.target.value)
            kit.setDraft(undefined)
          }}
        >
          <option value="">Choose a screen</option>
          {kit.draftScreens.map((screen) => (
            <option value={screen.id} key={screen.id}>
              {screen.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Shared corner radius{" "}
        <input
          type="number"
          min={0}
          disabled={kit.busy}
          max={64}
          value={kit.radius ?? kit.targetModel?.tokens.radius ?? 8}
          onChange={(event) =>
            kit.setRadius(
              Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : undefined,
            )
          }
        />
      </label>
    </div>
  )
}

function KitDraftButtons({ kit, prepare }: { kit: Kit; prepare: () => Promise<void> }) {
  return (
    <div className="flex flex-wrap gap-2">
      {kit.draft ? (
        <button
          className="q-btn sm primary"
          type="button"
          disabled={kit.busy}
          onClick={() => void kit.run(kit.save)}
        >
          {kit.sharedRadiusChanged ? "Save instance and restyle design" : "Save instance"}
        </button>
      ) : (
        <button
          className="q-btn sm"
          type="button"
          disabled={kit.busy || !kit.screenId}
          onClick={() => void kit.run(prepare)}
        >
          Add draft instance
        </button>
      )}
      {kit.draft && (
        <button type="button" className="q-btn sm" onClick={() => kit.setDraft(undefined)}>
          Discard draft
        </button>
      )}
      {kit.undo && (
        <button
          className="q-btn sm"
          type="button"
          disabled={kit.busy}
          onClick={() => void kit.run(kit.revert)}
        >
          Undo
        </button>
      )}
    </div>
  )
}

function KitDraftPreview({ draft, radius }: { draft: KitDraft; radius: number | undefined }) {
  const screen = draft.draft.model.screens[draft.screenId]
  if (!screen) return null
  return (
    <DesignRenderer
      model={{
        ...draft.draft.model,
        tokens: {
          ...draft.draft.model.tokens,
          ...(radius === undefined ? {} : { radius }),
        },
        components: {
          ...draft.draft.model.components,
          ...Object.fromEntries(draft.definitions.map((part) => [part.id, part])),
        },
      }}
      screen={{ ...screen, root: withInstance(screen.root, draft.node) }}
      fidelity="high"
      playHotspots={false}
    />
  )
}

export function KitAddToDesign({
  kit,
  onLibrary,
  prepare,
}: {
  kit: Kit
  onLibrary: () => void
  prepare: () => Promise<void>
}) {
  return (
    <section className="ql-prod-card">
      <h4>Add to design</h4>
      {kit.canList && !kit.choosingTarget && (
        <button className="q-btn sm" type="button" onClick={() => void kit.run(kit.listTargets)}>
          Choose destination design
        </button>
      )}
      {kit.choosingTarget && <KitDestination kit={kit} />}
      {kit.targetName && kit.draftScreens.length ? (
        <>
          <KitTargetOptions kit={kit} />
          {kit.sharedRadiusChanged && (
            <p>Changes the corner radius across the destination design.</p>
          )}
          <KitDraftButtons kit={kit} prepare={prepare} />
        </>
      ) : (
        <button className="q-btn sm" type="button" onClick={onLibrary}>
          Open local Artifacts
        </button>
      )}
      {kit.draft && <KitDraftPreview draft={kit.draft} radius={kit.radius} />}
      {kit.error && <p role="alert">{kit.error}</p>}
      {kit.notice && <p role="status">{kit.notice}</p>}
    </section>
  )
}
