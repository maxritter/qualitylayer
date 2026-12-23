// The Studio's pages: a factory's own from its folder, saved as a factory draft; the repository's and
// the person's through their own route. An unsaved page lives in the session's draft store, like
// factory.yaml. A save that finds another text on disk writes nothing and asks which one stays.

import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { PAGE_NAMES, PAGE_SURFACES } from "../../core/factory/page-files.ts"
import type { PageSurface } from "../../core/factory/page-outline.ts"
import { addedSections } from "../../core/factory/page-schema.ts"
import type {
  ComponentDescriptor,
  ComponentScope,
  FactoryBrowserApi,
  FactoryRef,
  FactorySpec,
  FactoryStageDef,
  SharedPageView,
} from "../../factory-contracts.ts"
import { clearDraft, draftKey, getDraft, setDraft } from "./factory-drafts.ts"
import { addStagePageInYaml } from "./factory-helpers.ts"
import type { FactoryPages, PageNotice, PagePlace } from "./factory-pages.ts"
import { standardOutline } from "./standard-pages.ts"

const PagePreview = lazy(() => import("./PagePreview.tsx"))

const ownFile = (surface: PageSurface) => `pages/${PAGE_NAMES[surface]}`
const surfaceOf = (stage: FactoryStageDef | undefined): PageSurface | null =>
  PAGE_SURFACES.find((surface) => surface === stage?.surface) ?? null
const words = (cause: unknown) =>
  cause instanceof Error ? cause.message : "Could not save the page. Try again."

type OnDisk = { file: string; text: string | null; digest: string | null }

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
  /** A factory's own page as last read for the editor. */
  const [own, setOwn] = useState<OnDisk | null>(null)
  const [editing, setEditing] = useState<{ stage: string; place: PagePlace } | null>(null)
  const [notice, setNotice] = useState<PageNotice | null>(null)

  const readShared = useCallback(
    () =>
      api.sharedPages(scope).then(setShared, () => {
        // Without them the Studio shows a factory's own pages only.
        setShared([])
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

  const stageOf = (id: string) => spec.blueprint.stages[id]
  const keyOf = (place: PagePlace, file: string) =>
    `page:${place === "factory" ? draftKey(activeRef.projectId, activeRef.checkoutId, activeRef.factoryId) : place === "repository" ? `${scope.projectId}::${scope.checkoutId}` : ""}:${file}`

  /** The page of a stage in one place, there or not. */
  const onDisk = (stage: FactoryStageDef, surface: PageSurface, place: PagePlace): OnDisk => {
    if (place === "factory") {
      const file = stage.page?.file ?? ownFile(surface)
      return own?.file === file ? own : { file, text: stage.page?.text ?? null, digest: null }
    }
    const found = shared.find((each) => each.surface === surface && each.place === place)
    return found ?? { file: "", text: null, digest: null }
  }
  const placeOf = (id: string, stage: FactoryStageDef, surface: PageSurface): PagePlace | null => {
    if (editing?.stage === id) return editing.place
    if (stage.page !== undefined) return "factory"
    return (
      (["repository", "person"] as const).find(
        (place) => onDisk(stage, surface, place).text !== null,
      ) ?? null
    )
  }
  const at = (id: string) => {
    const stage = stageOf(id)
    const surface = surfaceOf(stage)
    if (stage === undefined || surface === null) return null
    const place = placeOf(id, stage, surface)
    return place === null
      ? { stage, surface, place, disk: null, key: "" }
      : {
          stage,
          surface,
          place,
          disk: onDisk(stage, surface, place),
          key: keyOf(place, onDisk(stage, surface, place).file),
        }
  }
  const outlineOf = (stage: FactoryStageDef, surface: PageSurface, place: PagePlace) =>
    standardOutline(surface, place === "factory" ? addedSections(stage) : [])

  const edit = async (id: string, place: PagePlace) => {
    const stage = stageOf(id)
    const surface = surfaceOf(stage)
    if (stage === undefined || surface === null) return
    let disk = onDisk(stage, surface, place)
    if (place === "factory" && stage.page !== undefined) {
      const { content, digest } = await api.readFile(activeRef, stage.page.file)
      disk = { file: stage.page.file, text: content, digest }
      setOwn(disk)
    }
    const key = keyOf(place, disk.file)
    if (disk.text === null && getDraft(key) === undefined)
      setDraft(key, { content: outlineOf(stage, surface, place), baseDigest: null })
    setNotice(null)
    setEditing({ stage: id, place })
  }

  /** Writes the page; the text on disk instead when it is another one than the edit started from. */
  const write = async (
    { stage, surface, place, disk }: NonNullable<ReturnType<typeof at>>,
    text: string,
    expectedDigest: string | null,
  ): Promise<OnDisk | null> => {
    if (disk === null || place === null) return null
    if (place !== "factory") {
      const saved = await api.writeSharedPage(scope, { surface, place, text, expectedDigest })
      return "conflict" in saved ? saved.page : null
    }
    const files = [{ relPath: disk.file, expectedDigest, content: text }]
    if (stage.page === undefined) {
      const yaml = await api.readFile(activeRef, "factory.yaml")
      files.push({
        relPath: "factory.yaml",
        expectedDigest: yaml.digest,
        content: addStagePageInYaml(yaml.content, stage.id, disk.file),
      })
    }
    const draft = { ref: activeRef, baseTreeDigest: treeDigest, files }
    const checked = await api.validateDraft(draft)
    const wrong = checked.diagnostics.find((each) => each.severity === "error")
    if (!checked.valid)
      throw new Error(wrong === undefined ? "The factory is not valid." : wrong.message)
    const saved = await api.commitDraft(draft)
    if ("conflict" in saved) {
      const [first] = saved.conflicts
      return first === undefined
        ? null
        : { file: first.relPath, text: first.diskContent, digest: first.diskDigest || null }
    }
    const { content, digest } = await api.readFile(activeRef, disk.file)
    setOwn({ file: disk.file, text: content, digest })
    return null
  }

  const save = async (id: string, over?: string | null) => {
    const page = at(id)
    const draft = page === null ? undefined : getDraft(page.key)
    if (page === null || page.disk === null || draft === undefined) return
    setNotice(null)
    try {
      const expected = over === undefined ? draft.baseDigest : over
      const other = await write(page, draft.content, expected)
      if (other !== null) {
        setNotice({
          text: `${other.file} changed on disk.`,
          ...(other.file === page.disk.file ? replacing(page, other, id) : {}),
        })
        return
      }
      clearDraft(page.key)
      await readShared()
      onSaved()
    } catch (cause) {
      setNotice({ text: words(cause) })
    }
  }
  /** The two answers to a text that changed on disk: take it, or write over it. */
  const replacing = (page: NonNullable<ReturnType<typeof at>>, other: OnDisk, id: string) => ({
    reload: () => {
      clearDraft(page.key)
      setNotice(null)
      if (page.place === "factory") setOwn(other)
      else void readShared()
    },
    keep: () => void save(id, other.digest),
  })

  const edited = editing === null ? null : at(editing.stage)
  return {
    page: (id) => {
      const page = at(id)
      if (page === null) return null
      const { surface, place, disk, key } = page
      if (place === null || disk === null) {
        const text = outlineOf(page.stage, surface, "person")
        return { file: "", surface, from: "standard", text, saved: text }
      }
      return {
        file: disk.file,
        surface,
        from: place,
        text: getDraft(key)?.content ?? disk.text ?? "",
        saved: disk.text,
      }
    },
    places: (id) => {
      const stage = stageOf(id)
      const surface = surfaceOf(stage)
      if (stage === undefined || surface === null || stage.page !== undefined) return null
      return {
        ...(spec.builtIn ? {} : { factory: ownFile(surface) }),
        ...Object.fromEntries(
          shared.filter((each) => each.surface === surface).map(({ place, file }) => [place, file]),
        ),
      }
    },
    editing: editing?.stage ?? null,
    onEdit: (id, place = "factory") => {
      if (id === null) setEditing(null)
      else edit(id, place).catch((cause) => setNotice({ text: words(cause) }))
    },
    onChange: (id, text) => {
      const page = at(id)
      if (page === null || page.disk === null) return
      const draft = getDraft(page.key)
      if (text === page.disk.text) clearDraft(page.key)
      else
        setDraft(page.key, {
          content: text,
          baseDigest: draft ? draft.baseDigest : page.disk.digest,
        })
    },
    onSave: (id) => void save(id),
    onRemove: (id, place) => {
      const page = at(id)
      if (page === null || place === "factory") return
      const { digest } = onDisk(page.stage, page.surface, place)
      api
        .writeSharedPage(scope, {
          surface: page.surface,
          place,
          text: null,
          expectedDigest: digest,
        })
        .then(async (result) => {
          await readShared()
          if ("conflict" in result) onError(`${result.page.file} changed on disk.`)
          else onSaved()
        })
        .catch((cause) => onError(words(cause)))
    },
    notice,
    standard:
      edited === null || edited.place === null
        ? ""
        : outlineOf(edited.stage, edited.surface, edited.place),
    blocks,
    preview: (page, outline, entries, light) => (
      <Suspense fallback={null}>
        <PagePreview
          stageName={edited?.stage.displayName ?? ""}
          surface={page.surface}
          outline={outline}
          entries={entries}
          light={light}
          scope={scope}
          components={api.components}
        />
      </Suspense>
    ),
  }
}
