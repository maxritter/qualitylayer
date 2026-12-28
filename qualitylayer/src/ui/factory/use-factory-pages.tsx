// The Studio's pages: a factory's own from its folder, saved as a factory draft; the repository's and
// the person's through their own route. An unsaved page lives in the session's draft store, like
// factory.yaml. page-sources.ts says which page a stage has, page-actions.ts changes it.

import { useCallback, useEffect, useMemo, useState } from "react"
import type {
  ComponentDescriptor,
  ComponentScope,
  FactoryBrowserApi,
  FactoryRef,
  FactorySpec,
  SharedPageView,
} from "../../factory-contracts.ts"
import type { FactoryPages, PageNotice } from "./factory-pages.ts"
import {
  changePage,
  openPage,
  type PageEditing,
  pageFailure,
  removePage,
  savePage,
} from "./page-actions.ts"
import {
  type OnDisk,
  otherPlaces,
  outlineFor,
  type PageSources,
  pageAt,
  shownPage,
} from "./page-sources.ts"

export function useFactoryPages({
  api,
  activeRef,
  scope,
  spec,
  treeDigest,
  components,
  onSaved,
  onError,
}: {
  api: FactoryBrowserApi
  activeRef: FactoryRef
  scope: ComponentScope
  spec: FactorySpec | null
  treeDigest: string
  components: readonly ComponentDescriptor[]
  /** The factory reads again: its definition, and what Git says of its files. */
  onSaved: () => void
  onError: (message: string) => void
}): FactoryPages | null {
  const [shared, setShared] = useState<readonly SharedPageView[] | null>(null)
  const [own, setOwn] = useState<OnDisk | null>(null)
  const [editing, setEditing] = useState<PageSources["editing"]>(null)
  const [notice, setNotice] = useState<PageNotice | null>(null)

  const readShared = useCallback(
    () =>
      api
        .sharedPages(scope)
        // Without them the Studio shows a factory's own pages only.
        .catch((): readonly SharedPageView[] => [])
        .then((pages) => {
          setShared(pages)
          return pages
        }),
    [api, scope],
  )
  useEffect(() => void readShared(), [readShared])
  // biome-ignore lint/correctness/useExhaustiveDependencies: another factory closes the editor
  useEffect(() => {
    setEditing(null)
    setOwn(null)
    setNotice(null)
  }, [activeRef])

  const blocks = useMemo(
    () =>
      components
        .filter((each) => each.kind === "plan-block")
        .map(({ ref, title }) => ({ ref, title: title || ref })),
    [components],
  )
  if (spec === null || shared === null) return null

  const sources: PageSources = { activeRef, scope, spec, shared, own, editing }
  const editor: PageEditing = {
    api,
    sources,
    treeDigest,
    readShared,
    setOwn,
    setEditing,
    setNotice,
    onSaved,
    onError,
  }
  const edited = editing === null ? null : pageAt(sources, editing.stage)
  return {
    page: (id) => shownPage(sources, id),
    places: (id) => otherPlaces(sources, id),
    editing: editing?.stage ?? null,
    onEdit: (id, place = "factory") => {
      if (id === null) setEditing(null)
      else openPage(editor, id, place).catch((cause) => setNotice({ text: pageFailure(cause) }))
    },
    onChange: (id, text) => changePage(editor, id, text),
    onSave: (id) => void savePage(editor, id),
    onRemove: (id, place) => void removePage(editor, id, place),
    notice,
    standard: edited === null ? "" : outlineFor(edited, edited.place),
    blocks,
  }
}
