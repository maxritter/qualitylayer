import { useCallback, useEffect, useRef, useState } from "react"
import {
  type Artifact,
  type ArtifactPageInfo,
  folderArtifactOf,
} from "../../core/artifact/format.ts"
import { useArtifactViewing } from "../viewing.tsx"
import type { ArtifactManager } from "./artifact-manager.ts"

type OtherPageState = {
  file: string
  html: string | null
  error: string | null
}

function buildPageManager(args: {
  manager: ArtifactManager | undefined
  paged: boolean
  current: ArtifactPageInfo | undefined
  artifact: Artifact | null
  switchPage: (file: string | null) => void
}): ArtifactManager | undefined {
  const { manager, paged, current, artifact, switchPage } = args
  if (manager === undefined || !paged || current === undefined || artifact === null) {
    return manager
  }
  const folderOf = (file: string) => file.slice(0, file.lastIndexOf("/"))
  return {
    ...manager,
    file: current.file,
    onChanged: (next, deleted) => {
      if (deleted && next === artifact.file) {
        manager.onChanged(next, true)
        return
      }
      if (folderArtifactOf(next) !== null && folderOf(next) === folderOf(artifact.file)) {
        if (deleted) switchPage(null)
        manager.onChanged(artifact.file)
      } else {
        manager.onChanged(next, deleted)
      }
    },
  }
}

function useInitialPageSync(args: {
  artifactFile: string | null
  initialPage: string | undefined
  entryFile: string | undefined
  viewQuery: string | undefined
  setPageFile: (file: string | null) => void
  setOther: (updater: (prev: OtherPageState | null) => OtherPageState | null) => void
}) {
  const { artifactFile, initialPage, entryFile, viewQuery, setPageFile, setOther } = args
  const shownTarget = useRef<{
    file: string
    page: string | undefined
    query: string | undefined
  } | null>(null)
  useEffect(() => {
    if (artifactFile === null) return
    const before = shownTarget.current
    if (
      before?.file === artifactFile &&
      before.page === initialPage &&
      before.query === viewQuery
    ) {
      return
    }
    shownTarget.current = { file: artifactFile, page: initialPage, query: viewQuery }
    const target = initialPage !== undefined && initialPage !== entryFile ? initialPage : null
    setPageFile(target)
    setOther((previous) =>
      before?.file === artifactFile && previous?.file === target ? previous : null,
    )
  }, [artifactFile, initialPage, entryFile, viewQuery, setPageFile, setOther])
}

function useOtherPageLoad(args: {
  artifactFile: string | null
  otherFile: string | null
  stamp: number
  revision: string | undefined
  otherTry: number
  loadPage: ((file: string) => Promise<string>) | undefined
  setOther: (
    next: OtherPageState | null | ((prev: OtherPageState | null) => OtherPageState | null),
  ) => void
}) {
  const { artifactFile, otherFile, stamp, revision, otherTry, loadPage, setOther } = args
  const loader = useRef(loadPage)
  loader.current = loadPage
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page is read again when the artifact changed
  useEffect(() => {
    const load = loader.current
    if (otherFile === null || load === undefined) return
    let live = true
    setOther((previous) => (previous?.file === otherFile ? previous : null))
    load(otherFile)
      .then((page) => live && setOther({ file: otherFile, html: page, error: null }))
      .catch(
        (cause: unknown) =>
          live &&
          setOther({
            file: otherFile,
            html: null,
            error: cause instanceof Error ? cause.message : String(cause),
          }),
      )
    return () => {
      live = false
    }
  }, [artifactFile, otherFile, stamp, revision, otherTry, setOther])
}

export type FolderPageState = ReturnType<typeof useFolderPageState>

export function useFolderPageState(args: {
  artifact: Artifact | null
  html: string | null
  error: string | null
  initialPage: string | undefined
  viewQuery: string | undefined
  loadPage: ((file: string) => Promise<string>) | undefined
  onRetry: (() => void) | undefined
  onPageChange: ((file: string) => void) | undefined
  manager: ArtifactManager | undefined
  onResetLayout: () => void
}) {
  const {
    artifact,
    html,
    error,
    initialPage,
    viewQuery,
    loadPage,
    onRetry,
    onPageChange,
    manager,
    onResetLayout,
  } = args
  const [pageFile, setPageFile] = useState<string | null>(initialPage ?? null)
  const [other, setOther] = useState<OtherPageState | null>(null)
  const [otherTry, setOtherTry] = useState(0)
  const [linkedSection, setLinkedSection] = useState<{ file: string; section: string } | null>(null)

  const pages: ArtifactPageInfo[] = artifact?.pages ?? []
  const paged = pages.length > 1 && loadPage !== undefined
  const entryPage = pages[0]
  const current = paged ? (pages.find((p) => p.file === pageFile) ?? entryPage) : undefined
  const onEntry = current === undefined || current.file === entryPage?.file
  const otherFile = onEntry ? null : (current?.file ?? null)
  const retryPage = onEntry ? onRetry : () => setOtherTry((value) => value + 1)
  const artifactFile = artifact?.file ?? null
  const shownFile = current?.file ?? artifactFile

  useEffect(() => {
    if (shownFile) onPageChange?.(shownFile)
  }, [shownFile, onPageChange])
  useArtifactViewing(shownFile)

  const switchPage = useCallback(
    (file: string | null) => {
      setPageFile(file)
      setLinkedSection(null)
      onResetLayout()
    },
    [onResetLayout],
  )

  useInitialPageSync({
    artifactFile,
    initialPage,
    entryFile: entryPage?.file,
    viewQuery,
    setPageFile,
    setOther,
  })
  useOtherPageLoad({
    artifactFile,
    otherFile,
    stamp: artifact?.updated ?? 0,
    revision: artifact?.revision,
    otherTry,
    loadPage,
    setOther,
  })

  const shown = onEntry ? { html, error } : otherFile === other?.file ? other : null
  const pageManager = buildPageManager({ manager, paged, current, artifact, switchPage })

  return {
    pages,
    paged,
    entryPage,
    current,
    onEntry,
    artifactFile,
    shownFile,
    pageHtml: shown?.html ?? null,
    pageError: shown?.error ?? null,
    retryPage,
    linkedSection,
    setLinkedSection,
    switchPage,
    pageManager,
  }
}

/** The name of the page that is open, for what tells the pages of a folder apart; none for a single page. */
export const openPageOf = (
  pages: readonly ArtifactPageInfo[] | undefined,
  file: string,
): string | undefined =>
  pages && pages.length > 1 ? pages.find((page) => page.file === file)?.page : undefined
