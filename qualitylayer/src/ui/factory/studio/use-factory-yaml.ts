// factory.yaml of the open factory: the text on disk, or the person's unsaved one from the draft store
// of this browser, and its save.
import { useCallback, useEffect, useRef, useState } from "react"
import type { FactoryBrowserApi, FactoryRef } from "../../../factory-contracts.ts"
import type { YamlSaveResult } from "../blueprint/use-yaml-check.ts"
import {
  clearDraft,
  draftKey,
  type FactoryDraft,
  getDraft,
  isOvertaken,
  setDraft,
  settleDraft,
} from "../factory-drafts.ts"
import { errorWords } from "../factory-format.ts"
import { latestRead } from "./latest-read.ts"
import type { DefinitionFile } from "./use-definition-file.ts"
import type { FactoryDetail, FactorySource } from "./use-factory-detail.ts"
import { useFactoryReset } from "./use-factory-reset.ts"

type YamlText = { content: string; digest: string | null }

const draftText = ({ content, baseDigest }: FactoryDraft): YamlText => ({
  content,
  digest: baseDigest,
})

/** The shown text, replaced only where the draft says something else. */
const withDraft = (shown: YamlText, { content, baseDigest }: FactoryDraft): YamlText =>
  shown.content === content ? shown : { content, digest: baseDigest ?? shown.digest }

export const yamlDraftKey = (ref: FactoryRef): string =>
  draftKey(ref.projectId, ref.checkoutId, ref.factoryId)

/** The file on disk, unless the person edited it while it was loading: that edit wins. */
async function readYaml(
  api: FactoryBrowserApi,
  ref: FactoryRef,
  draftNow: () => FactoryDraft | undefined,
): Promise<{ text: YamlText; files: readonly string[]; edited: boolean }> {
  const { content, digest, files } = await api.readFile(ref, "factory.yaml")
  const draft = draftNow()
  const text = draft
    ? { content: draft.content, digest: draft.baseDigest ?? digest }
    : { content, digest }
  return { text, files, edited: draft !== undefined }
}

/** The file as read, without the words it replaces; any that came meanwhile, e.g. from another window, stay. */
function textAfter(key: string, read: YamlText, dropped: FactoryDraft | undefined): YamlText {
  if (dropped) clearDraft(key, dropped.content)
  const left = getDraft(key)
  return left ? withDraft(read, left) : read
}

export function useFactoryYaml(
  { api, activeRef, ready, setError }: FactorySource,
  { selected, setFiles, setContent: setFileContent }: DefinitionFile,
) {
  const [text, setText] = useState<YamlText>({ content: "", digest: null })
  const [loading, setLoading] = useState(false)
  const reqRef = useRef(0)

  useFactoryReset(activeRef, () => {
    reqRef.current += 1
    setText({ content: "", digest: null })
    setLoading(false)
  })

  const load = useCallback(
    async (forceDisk = false) => {
      if (!ready) return
      const key = yamlDraftKey(activeRef)
      const draftNow = () => (forceDisk ? undefined : getDraft(key))
      const cached = draftNow()
      if (cached) {
        setText(draftText(cached))
        return
      }
      const dropped = forceDisk ? getDraft(key) : undefined
      await latestRead(reqRef, {
        read: () => readYaml(api, activeRef, draftNow),
        done: ({ files, text: read, edited }) => {
          setFiles(files)
          if (!edited && selected === "factory.yaml") setFileContent(read.content)
          setText(textAfter(key, read, dropped))
        },
        failed: (err) => setError(errorWords(err, "Could not read factory.yaml.")),
        setLoading,
      })
    },
    [activeRef, api, ready, selected, setFiles, setFileContent, setError],
  )

  /** A read still in flight must not replace what the person is typing. */
  const stopReading = () => {
    reqRef.current += 1
    setLoading(false)
  }

  return { ...text, setText, loading, load, stopReading }
}

export type FactoryYaml = ReturnType<typeof useFactoryYaml>

/** Writing the unsaved text, beside another window that may write it too. */
function useWords(key: string, draft: FactoryDraft | undefined, yaml: FactoryYaml) {
  // Words another window wrote show here too.
  const { setText } = yaml
  const words = draft?.content
  useEffect(() => {
    const now = getDraft(key)
    if (now && now.content === words) setText((shown) => withDraft(shown, now))
  }, [key, words, setText])

  /** Another window's words that this one does not show yet come first and are never written over. */
  function overtaken(): boolean {
    const now = isOvertaken(key, words) ? getDraft(key) : undefined
    if (now) yaml.setText((shown) => withDraft(shown, now))
    return now !== undefined
  }

  function type(next: string) {
    if (overtaken()) return
    yaml.stopReading()
    yaml.setText((shown) => ({ ...shown, content: next }))
    setDraft(key, { content: next, baseDigest: getDraft(key)?.baseDigest ?? yaml.digest })
  }

  /** Takes over a text the panel wrote; `digest` is the file it was written from. */
  function put(content: string, digest: string | null) {
    if (overtaken()) return
    yaml.stopReading()
    yaml.setText({ content, digest })
    setDraft(key, { content, baseDigest: digest })
  }
  return { type, put }
}

/** The edits of factory.yaml: typed in the editor, or values chosen in the panel. */
export function useYamlEdits(source: FactorySource, yaml: FactoryYaml, detail: FactoryDetail) {
  const { api, activeRef } = source
  const key = yamlDraftKey(activeRef)
  const draft = getDraft(key)
  const open = useRef(key)
  open.current = key
  /** Saves on their way: until they are answered, the file on disk is not the one to go back to. */
  const sending = useRef(0)

  const { type, put } = useWords(key, draft, yaml)

  async function commit(): Promise<YamlSaveResult> {
    const { content, baseDigest } = getDraft(key) ?? { content: yaml.content, baseDigest: null }
    sending.current += 1
    try {
      const saved = await api.commitDraft({
        ref: activeRef,
        baseTreeDigest: detail.treeDigest,
        files: [{ relPath: "factory.yaml", expectedDigest: baseDigest ?? yaml.digest, content }],
      })
      if ("conflict" in saved) return saved
      // The new digest, so a second save never fails on the one before.
      const latest = await api.readFile(activeRef, "factory.yaml").catch(() => null)
      // Another text on disk is somebody else's: the next save has to meet it as a conflict.
      const digest = latest?.content === content ? latest.digest : baseDigest
      settleDraft(key, content, digest)
      if (open.current !== key) return { saved: true }
      yaml.stopReading()
      const unsaved = getDraft(key)
      if (unsaved) yaml.setText(draftText(unsaved))
      else if (latest) yaml.setText({ content: latest.content, digest: latest.digest })
      detail.setTreeDigest(saved.treeDigest)
      detail.setSpec(saved.spec)
      detail.setReadiness((prev) => (prev ? { ...prev, gitVisibility: saved.gitVisibility } : prev))
      return { saved: true }
    } finally {
      sending.current -= 1
    }
  }

  function discard() {
    if (draft) clearDraft(key, draft.content)
    void yaml.load(true)
  }

  const isSending = () => sending.current > 0
  return { draft, dirty: draft !== undefined, type, put, commit, discard, isSending }
}

export type YamlEdits = ReturnType<typeof useYamlEdits>
