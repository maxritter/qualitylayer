// Multi-screen pager state, keyboard stepping, and lazy HTML loading for `ArtifactPreviewDialog`.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ArtifactLayout } from "./ArtifactPageFrame.tsx"

export type PreviewScreenEntry = {
  title: string
  file: string
  section?: string
}

function isEditableFocused(): boolean {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return false
  return active.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName)
}

export function resolvePagerScreens(opts: {
  name: string
  file?: string
  section?: string
  screens?: readonly PreviewScreenEntry[]
  measured: ArtifactLayout | null
}): { kind: "files" | "sections"; list: PreviewScreenEntry[] } {
  if (opts.screens && opts.screens.length > 1) {
    return { kind: "files", list: [...opts.screens] }
  }
  const parts = (opts.measured?.parts ?? []).filter(
    (part) => part.id && part.id !== "what-this-shows",
  )
  if (parts.length > 1) {
    return {
      kind: "sections",
      list: parts.map((part) => ({
        id: part.id,
        title: part.label || part.id,
        file: opts.file ?? opts.name,
        section: part.id,
      })),
    }
  }
  return {
    kind: "sections",
    list: [
      {
        title: opts.name,
        file: opts.file ?? opts.name,
        ...(opts.section ? { section: opts.section } : {}),
      },
    ],
  }
}

function findInitialScreenIndex(
  list: readonly PreviewScreenEntry[],
  file?: string,
  section?: string,
): number {
  const idx = list.findIndex((entry) => {
    const matchesFile = Boolean(
      file && entry.file === file && (!section || entry.section === section),
    )
    return matchesFile || Boolean(section && entry.section === section)
  })
  return Math.max(0, idx)
}

function useRemoteScreenHtml(opts: {
  open: boolean
  kind: "files" | "sections"
  activeFile?: string
  initialFile?: string
  loadScreenHtml?: ((file: string) => Promise<string>) | null
}): Record<string, string> {
  const { open, kind, activeFile, initialFile, loadScreenHtml } = opts
  const [loadedHtml, setLoadedHtml] = useState<Record<string, string>>({})
  useEffect(() => {
    const canLoad = open && kind === "files" && Boolean(loadScreenHtml)
    if (!canLoad || !activeFile || activeFile === initialFile || !loadScreenHtml) return
    if (loadedHtml[activeFile] !== undefined) return
    let cancelled = false
    void loadScreenHtml(activeFile).then(
      (text) => {
        if (!cancelled) setLoadedHtml((prev) => ({ ...prev, [activeFile]: text }))
      },
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [open, kind, activeFile, initialFile, loadScreenHtml, loadedHtml])
  return loadedHtml
}

function usePagerArrowKeys(open: boolean, total: number, pageBy: (delta: -1 | 1) => void): void {
  useEffect(() => {
    if (!open || total <= 1) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableFocused()) return
      if (event.key === "ArrowLeft") {
        event.preventDefault()
        pageBy(-1)
      } else if (event.key === "ArrowRight") {
        event.preventDefault()
        pageBy(1)
      }
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [open, total, pageBy])
}

export function usePreviewPager(opts: {
  open: boolean
  name: string
  file?: string
  html: string
  section?: string
  screens?: readonly PreviewScreenEntry[]
  measured: ArtifactLayout | null
  loadScreenHtml?: ((file: string) => Promise<string>) | null
}) {
  const { open, name, file, html, section, screens, measured, loadScreenHtml } = opts
  const pagerModel = useMemo(
    () => resolvePagerScreens({ name, file, section, screens, measured }),
    [name, file, section, screens, measured],
  )
  const initialIdx = findInitialScreenIndex(pagerModel.list, file, section)
  const [screenIndex, setScreenIndex] = useState(initialIdx)
  const userPaged = useRef(false)
  const openTargetKey = `${open ? "1" : "0"}:${file ?? ""}:${section ?? ""}`
  const lastOpenTargetKey = useRef(openTargetKey)
  if (lastOpenTargetKey.current !== openTargetKey) {
    lastOpenTargetKey.current = openTargetKey
    userPaged.current = false
  }
  useEffect(() => {
    if (open && !userPaged.current) setScreenIndex(initialIdx)
  }, [open, initialIdx])

  const pageBy = useCallback(
    (delta: -1 | 1) => {
      userPaged.current = true
      setScreenIndex((prev) => Math.max(0, Math.min(pagerModel.list.length - 1, prev + delta)))
    },
    [pagerModel.list.length],
  )
  const safeIndex = Math.min(screenIndex, Math.max(0, pagerModel.list.length - 1))
  const activeScreen = pagerModel.list[safeIndex]
  const activeFile = activeScreen?.file ?? file
  const activeSection = activeScreen?.section ?? section
  const activeTitle = activeScreen?.title ?? name
  const activeScreenKey = `${activeFile ?? name}#${activeSection ?? ""}`

  const loadedHtml = useRemoteScreenHtml({
    open,
    kind: pagerModel.kind,
    activeFile,
    initialFile: file,
    loadScreenHtml,
  })
  usePagerArrowKeys(open, pagerModel.list.length, pageBy)

  const shownHtml = activeFile && activeFile !== file ? (loadedHtml[activeFile] ?? html) : html
  const pager =
    pagerModel.list.length > 1
      ? {
          index: safeIndex,
          total: pagerModel.list.length,
          label: activeTitle,
          onPrev: () => pageBy(-1),
          onNext: () => pageBy(1),
        }
      : null

  return {
    safeIndex,
    totalScreens: pagerModel.list.length,
    activeFile,
    activeSection,
    activeTitle,
    activeScreenKey,
    shownHtml,
    pager,
    pageBy,
  }
}
