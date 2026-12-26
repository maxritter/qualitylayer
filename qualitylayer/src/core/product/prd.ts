// Flow-backed PRD generator preserving existing story IDs and linked tasks across syncs.

import { createHash } from "node:crypto"
import { err, ok, type Result } from "../../ctx.ts"
import type { DesignFlow, DesignModel } from "../design/schema.ts"
import { readNamedDesign } from "../design/store.ts"
import { withProductLock } from "./lock.ts"
import {
  branchStory,
  existingRecords,
  type Generation,
  stepStories,
  storyIds,
} from "./prd-stories.ts"
import type { PrdDocument, PrdEpic, PrdStory, ProductPrinciple } from "./schema.ts"
import {
  type LoadedProduct,
  readProductWorkspace,
  savePrdDocument,
  writeProductDoc,
} from "./store.ts"

function fingerprintFlows(flows: readonly DesignFlow[]): string {
  return createHash("sha256")
    .update(
      JSON.stringify(flows.map((f) => ({ id: f.id, name: f.name, type: f.type, steps: f.steps }))),
    )
    .digest("hex")
    .slice(0, 16)
}

/**
 * Derive Epics (one per master flow) and Stories (one per spine step and branch flow)
 * from a DesignModel, preserving existing Story IDs, custom acceptance criteria, and linked tasks.
 */
export function generatePrdFromDesign(
  design: DesignModel,
  existing: PrdDocument,
  principles: readonly ProductPrinciple[],
): PrdDocument {
  const flows = Object.values(design.flows).sort((a, b) => a.id.localeCompare(b.id))
  const branches = flows.filter((f) => f.type !== "master")
  const from: Generation = {
    ...existingRecords(existing),
    design,
    ruleRefs: principles.slice(0, 2).map((p) => `Principle ${p.number}`),
    nextId: storyIds(existing),
  }
  const reserved = new Set(existing.epics.map((ep) => ep.id))
  let serial = 0
  const epics: PrdEpic[] = []
  const stories: PrdStory[] = []
  for (const [mIdx, flow] of flows.filter((f) => f.type === "master").entries()) {
    const prevEpic = from.epicByFlow.get(flow.id)
    let epicId = prevEpic?.id
    if (!epicId) {
      do {
        epicId = `epc_${++serial}`
      } while (reserved.has(epicId))
    }
    // Attach branch flows that belong to this master flow (or unattached branches on first master)
    const attached = branches.filter(
      (b) => b.parentFlowId === flow.id || (b.parentFlowId === undefined && mIdx === 0),
    )
    const own = [
      ...stepStories(from, flow, epicId),
      ...attached.map((branch) => branchStory(from, branch, epicId)),
    ]
    stories.push(...own)
    epics.push({
      ...prevEpic,
      id: epicId,
      flowId: flow.id,
      name: prevEpic?.name ?? flow.name,
      summary:
        prevEpic?.summary ?? `${flow.steps.length} main step(s) and ${attached.length} branch(es).`,
      storyIds: own.map(({ id }) => id),
    })
  }

  // Board cards and tasks still refer to these stories after their step disappears.
  const active = new Set(stories.map((story) => story.id))
  for (const story of existing.stories) {
    if (!active.has(story.id))
      stories.push(story.flowId ? { ...story, removedFromFlow: true } : story)
  }
  for (const epic of existing.epics) {
    if (!epics.some((current) => current.id === epic.id)) epics.push(epic)
  }
  return {
    ...existing,
    v: 1,
    fingerprint: fingerprintFlows(flows),
    epics,
    stories,
  }
}

/** A product without a design takes this one; the caller holds the lock. */
async function linkFirstDesign(repoRoot: string, loaded: LoadedProduct, name: string) {
  if (loaded.product.defaultDesignArtifact) return ok(null)
  return writeProductDoc(repoRoot, loaded, { ...loaded.product, defaultDesignArtifact: name })
}

/**
 * Sync `.qualitylayer/product/prd.json` from the project's linked Design Artifact flows. A product
 * without a design takes the one named here, so its stories find their screens.
 */
export async function syncPrdFromDesignArtifact(
  repoRoot: string,
  artifactName?: string,
): Promise<Result<PrdDocument>> {
  return withProductLock(repoRoot, async () => {
    const loaded = await readProductWorkspace(repoRoot)
    if (!loaded.ok) return loaded
    const name = artifactName ?? loaded.data.product.defaultDesignArtifact
    if (!name) {
      return err({
        code: "bad_args",
        message:
          "No design artifact linked; pass --artifact <name> or import a MakeKit folder first.",
      })
    }
    // A missing design must not read as an empty one: that would drop every story.
    const design = await readNamedDesign(repoRoot, name)
    if (!design.ok) return design
    const linked = await linkFirstDesign(repoRoot, loaded.data, name)
    if (!linked.ok) return linked
    if (loaded.data.prd.records?.length)
      return savePrdDocument(repoRoot, {
        ...loaded.data.prd,
        fingerprint: fingerprintFlows(
          Object.values(design.data.model.flows).sort((a, b) => a.id.localeCompare(b.id)),
        ),
      })
    const nextPrd = generatePrdFromDesign(
      design.data.model,
      loaded.data.prd,
      loaded.data.principles,
    )
    return savePrdDocument(repoRoot, nextPrd)
  })
}
