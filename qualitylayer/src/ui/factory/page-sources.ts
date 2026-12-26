// Where the page of a stage comes from: the editor's place, the factory's own folder, the repository
// or the person, and Standard's outline when none of them has one.
import { PAGE_NAMES, PAGE_SURFACES } from "../../core/factory/page-files.ts"
import type { PageSurface } from "../../core/factory/page-outline.ts"
import { addedSections } from "../../core/factory/page-schema.ts"
import type {
  ComponentScope,
  FactoryRef,
  FactorySpec,
  FactoryStageDef,
  SharedPageView,
} from "../../factory-contracts.ts"
import { draftKey, getDraft } from "./factory-drafts.ts"
import type { FactoryPageFile, FactoryPages, PagePlace } from "./factory-pages.ts"
import { standardOutline } from "./standard-pages.ts"

export type OnDisk = { file: string; text: string | null; digest: string | null }

/** Everything read so far that decides which page a stage has. */
export type PageSources = {
  activeRef: FactoryRef
  scope: ComponentScope
  spec: FactorySpec
  shared: readonly SharedPageView[]
  /** A factory's own page as last read for the editor. */
  own: OnDisk | null
  editing: { stage: string; place: PagePlace } | null
}

type PagedStage = { stage: FactoryStageDef; surface: PageSurface }
export type StagePageAt = PagedStage & { place: PagePlace; disk: OnDisk; key: string }

const ownFile = (surface: PageSurface) => `pages/${PAGE_NAMES[surface]}`

/** The stage and the kind of page it shows; null for a stage without one. */
export function pagedStage({ spec }: PageSources, id: string): PagedStage | null {
  const stage = spec.blueprint.stages[id]
  const surface = PAGE_SURFACES.find((each) => each === stage?.surface)
  return stage && surface ? { stage, surface } : null
}

function placeKey({ activeRef, scope }: PageSources, place: PagePlace): string {
  if (place === "factory")
    return draftKey(activeRef.projectId, activeRef.checkoutId, activeRef.factoryId)
  return place === "repository" ? `${scope.projectId}::${scope.checkoutId}` : ""
}

export const pageKey = (sources: PageSources, place: PagePlace, file: string): string =>
  `page:${placeKey(sources, place)}:${file}`

/** The page of a stage in one place, there or not. */
export function onDisk(
  { shared, own }: PageSources,
  { stage, surface }: PagedStage,
  place: PagePlace,
): OnDisk {
  if (place === "factory") {
    const file = stage.page?.file ?? ownFile(surface)
    return own?.file === file ? own : { file, text: stage.page?.text ?? null, digest: null }
  }
  const found = shared.find((each) => each.surface === surface && each.place === place)
  return found ?? { file: "", text: null, digest: null }
}

/** The place whose page applies; null when the stage takes Standard's. */
function placeOf(sources: PageSources, paged: PagedStage, id: string): PagePlace | null {
  if (sources.editing?.stage === id) return sources.editing.place
  if (paged.stage.page !== undefined) return "factory"
  const holds = (place: PagePlace) => onDisk(sources, paged, place).text !== null
  return (["repository", "person"] as const).find(holds) ?? null
}

/** The page a stage has now, in the place that gives it; null when none does. */
export function pageAt(sources: PageSources, id: string): StagePageAt | null {
  const paged = pagedStage(sources, id)
  const place = paged && placeOf(sources, paged, id)
  if (!paged || !place) return null
  const disk = onDisk(sources, paged, place)
  return { ...paged, place, disk, key: pageKey(sources, place, disk.file) }
}

/** Standard's page to start from; a factory's own one names what the stage adds, too. */
export const outlineFor = ({ stage, surface }: PagedStage, place: PagePlace): string =>
  standardOutline(surface, place === "factory" ? addedSections(stage) : [])

/** The page as the Studio shows it, with the person's unsaved words. */
export function shownPage(sources: PageSources, id: string): FactoryPageFile | null {
  const paged = pagedStage(sources, id)
  if (!paged) return null
  const page = pageAt(sources, id)
  if (!page) {
    const text = outlineFor(paged, "person")
    return { file: "", surface: paged.surface, from: "standard", text, saved: text }
  }
  const { surface, place, disk, key } = page
  const text = getDraft(key)?.content ?? disk.text ?? ""
  return { file: disk.file, surface, from: place, text, saved: disk.text }
}

/** The files a stage without a page of its own can take one from; null when it has its own. */
export function otherPlaces(sources: PageSources, id: string): ReturnType<FactoryPages["places"]> {
  const paged = pagedStage(sources, id)
  if (!paged || paged.stage.page !== undefined) return null
  const { surface } = paged
  return {
    ...(sources.spec.builtIn ? {} : { factory: ownFile(surface) }),
    ...Object.fromEntries(
      sources.shared
        .filter((each) => each.surface === surface)
        .map(({ place, file }) => [place, file]),
    ),
  }
}
