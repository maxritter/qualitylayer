// What the Studio does to a stage's page: open it, keep the person's words, save it in its place and
// take it away. A save that finds another text on disk writes nothing and asks which one stays.
import type { FactoryBrowserApi, SharedPageView, SharedPlace } from "../../factory-contracts.ts"
import { clearDraft, getDraft, setDraft, settleDraft } from "./factory-drafts.ts"
import { errorWords } from "./factory-format.ts"
import type { PageNotice, PagePlace } from "./factory-pages.ts"
import {
  type OnDisk,
  onDisk,
  outlineFor,
  type PageSources,
  pageAt,
  pagedStage,
  pageKey,
  type StagePageAt,
} from "./page-sources.ts"
import { addStagePageInYaml } from "./stage-page-yaml.ts"

export type PageEditing = {
  api: FactoryBrowserApi
  sources: PageSources
  treeDigest: string
  readShared: () => Promise<readonly SharedPageView[]>
  setOwn: (own: OnDisk) => void
  setEditing: (editing: PageSources["editing"]) => void
  setNotice: (notice: PageNotice | null) => void
  onSaved: () => void
  onError: (message: string) => void
}

export const pageFailure = (cause: unknown): string =>
  errorWords(cause, "Could not save the page. Try again.")

/** Opens the page of a stage in one place, with Standard's outline where nothing stands yet. */
export async function openPage(editor: PageEditing, id: string, place: PagePlace): Promise<void> {
  const { api, sources } = editor
  const paged = pagedStage(sources, id)
  if (!paged) return
  let disk = onDisk(sources, paged, place)
  const own = paged.stage.page
  if (place === "factory" && own !== undefined) {
    const { content, digest } = await api.readFile(sources.activeRef, own.file)
    disk = { file: own.file, text: content, digest }
    editor.setOwn(disk)
  }
  const key = pageKey(sources, place, disk.file)
  if (disk.text === null && getDraft(key) === undefined)
    setDraft(key, { content: outlineFor(paged, place), baseDigest: null })
  editor.setNotice(null)
  editor.setEditing({ stage: id, place })
}

/** The pages on their way to the disk, by draft: until they land, the words there are not the ones to stand by. */
const sending = new Map<string, number>()
const count = (key: string, by: number) => sending.set(key, (sending.get(key) ?? 0) + by)

/** Keeps the words as a draft until they are saved, or are the saved ones again. */
export function changePage({ sources }: PageEditing, id: string, text: string): void {
  const page = pageAt(sources, id)
  if (page === null) return
  const draft = getDraft(page.key)
  if (text === page.disk.text && !sending.get(page.key)) {
    if (draft) clearDraft(page.key, draft.content)
    return
  }
  setDraft(page.key, {
    content: text,
    baseDigest: draft ? draft.baseDigest : page.disk.digest,
  })
}

type PageWrite = { text: string; expectedDigest: string | null }

/** Writes the page; the text on disk instead when it is another one than the edit started from. */
const writePage = (editor: PageEditing, page: StagePageAt, write: PageWrite) =>
  page.place === "factory"
    ? writeOwnPage(editor, page, write)
    : writeSharedPage(editor, page, page.place, write)

async function writeSharedPage(
  { api, sources }: PageEditing,
  { surface }: StagePageAt,
  place: SharedPlace,
  write: PageWrite,
): Promise<OnDisk | null> {
  const saved = await api.writeSharedPage(sources.scope, { surface, place, ...write })
  return "conflict" in saved ? saved.page : null
}

async function writeOwnPage(
  editor: PageEditing,
  { stage, disk }: StagePageAt,
  { text, expectedDigest }: PageWrite,
): Promise<OnDisk | null> {
  const { api, treeDigest } = editor
  const ref = editor.sources.activeRef
  const files = [{ relPath: disk.file, expectedDigest, content: text }]
  if (stage.page === undefined) {
    const yaml = await api.readFile(ref, "factory.yaml")
    files.push({
      relPath: "factory.yaml",
      expectedDigest: yaml.digest,
      content: addStagePageInYaml(yaml.content, stage.id, disk.file),
    })
  }
  const draft = { ref, baseTreeDigest: treeDigest, files }
  const checked = await api.validateDraft(draft)
  const wrong = checked.diagnostics.find((each) => each.severity === "error")
  if (!checked.valid) throw new Error(wrong?.message ?? "The factory is not valid.")
  const saved = await api.commitDraft(draft)
  if ("conflict" in saved) {
    const [first] = saved.conflicts
    return first === undefined
      ? null
      : { file: first.relPath, text: first.diskContent, digest: first.diskDigest || null }
  }
  const { content, digest } = await api.readFile(ref, disk.file)
  editor.setOwn({ file: disk.file, text: content, digest })
  return null
}

/** The digest of the page as it was just written; the shared ones are read again with it. */
async function savedDigest(editor: PageEditing, { place, surface, disk }: StagePageAt) {
  const shared = await editor.readShared()
  if (place !== "factory")
    return shared.find((each) => each.surface === surface && each.place === place)?.digest ?? null
  return (await editor.api.readFile(editor.sources.activeRef, disk.file)).digest
}

/** `over` is the digest the person chose to write over; without it the edit's own start counts. */
export async function savePage(
  editor: PageEditing,
  id: string,
  over?: string | null,
): Promise<void> {
  const page = pageAt(editor.sources, id)
  const draft = page === null ? undefined : getDraft(page.key)
  if (page === null || draft === undefined) return
  editor.setNotice(null)
  count(page.key, 1)
  try {
    const expectedDigest = over === undefined ? draft.baseDigest : over
    const other = await writePage(editor, page, { text: draft.content, expectedDigest })
    if (other !== null) {
      editor.setNotice({
        text: `${other.file} changed on disk.`,
        ...(other.file === page.disk.file ? changedAnswers(editor, page, other, id) : {}),
      })
      return
    }
    settleDraft(page.key, draft.content, await savedDigest(editor, page))
    editor.onSaved()
  } catch (cause) {
    // Nothing was written: words that are the ones on disk again are no draft.
    if (page.disk.text !== null) clearDraft(page.key, page.disk.text)
    editor.setNotice({ text: pageFailure(cause) })
  } finally {
    count(page.key, -1)
  }
}

/** The two answers to a text that changed on disk: take it, or write over it. */
const changedAnswers = (editor: PageEditing, page: StagePageAt, other: OnDisk, id: string) => ({
  reload: () => {
    const draft = getDraft(page.key)
    if (draft) clearDraft(page.key, draft.content)
    editor.setNotice(null)
    if (page.place === "factory") editor.setOwn(other)
    else void editor.readShared()
  },
  keep: () => void savePage(editor, id, other.digest),
})

/** Deletes the page a shared place holds, so the next one in the order applies again. */
export async function removePage(editor: PageEditing, id: string, place: PagePlace): Promise<void> {
  const { api, sources } = editor
  const paged = pagedStage(sources, id)
  if (paged === null || place === "factory") return
  try {
    const { digest } = onDisk(sources, paged, place)
    const result = await api.writeSharedPage(sources.scope, {
      surface: paged.surface,
      place,
      text: null,
      expectedDigest: digest,
    })
    await editor.readShared()
    if ("conflict" in result) editor.onError(`${result.page.file} changed on disk.`)
    else editor.onSaved()
  } catch (cause) {
    editor.onError(pageFailure(cause))
  }
}
