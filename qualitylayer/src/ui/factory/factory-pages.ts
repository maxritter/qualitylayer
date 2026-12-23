// The pages of a factory's stages, as the Studio reads and edits them (use-factory-pages.tsx). Without
// a provider the Studio shows no page part.

import { createContext, type ReactNode } from "react"
import type { PageEntry, PageOutline, PageSurface } from "../../core/factory/page-outline.ts"
import type { StagePage } from "../../factory-contracts.ts"

/** Where a page is kept, the nearest first: the factory, the repository, the person. */
export type PagePlace = StagePage["from"]
/** `standard` for a stage none of them gives a page. */
export type PageSource = PagePlace | "standard"

export type FactoryPageFile = {
  /** `pages/plan.md`, in the factory's folder, the repository's or the person's. */
  file: string
  surface: PageSurface
  from: PageSource
  text: string
  /** The text on disk; null while the file is not there yet. */
  saved: string | null
}

/** Why the page is not saved, and what the person can do when the file changed on disk. */
export type PageNotice = { text: string; reload?: () => void; keep?: () => void }

export type PageBlock = { ref: string; title: string }

export type PreviewLight = { lit: string | null; onLight: (title: string | null) => void }

export type FactoryPages = {
  page: (stageId: string) => FactoryPageFile | null
  /** The files a stage without a page of its own can take one from; null when it has its own. */
  places: (stageId: string) => Partial<Record<PagePlace, string>> | null
  /** The stage whose page is open in the editor. */
  editing: string | null
  onEdit: (stageId: string | null, place?: PagePlace) => void
  onChange: (stageId: string, text: string) => void
  onSave: (stageId: string) => void
  /** Deletes the page a place holds, so the next one in the order applies again. */
  onRemove: (stageId: string, place: PagePlace) => void
  notice: PageNotice | null
  /** Standard's page of the edited stage as an outline, to start from. */
  standard: string
  /** The building blocks a page of this factory can use. */
  blocks: readonly PageBlock[]
  /** The page with sample content, drawn by the parts a task's page uses. */
  preview: (
    page: FactoryPageFile,
    outline: PageOutline,
    entries: readonly PageEntry[],
    light: PreviewLight,
  ) => ReactNode
}

export const FactoryPagesContext = createContext<FactoryPages | null>(null)
