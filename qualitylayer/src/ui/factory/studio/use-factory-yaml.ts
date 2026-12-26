// factory.yaml of the open factory: the text on disk, or the person's unsaved one from the draft store
// of this browser, and its save.
import { useCallback, useRef, useState } from "react"
import type { FactoryBrowserApi, FactoryRef } from "../../../factory-contracts.ts"
import type { YamlSaveResult } from "../blueprint/use-yaml-check.ts"
import { clearDraft, draftKey, type FactoryDraft, getDraft, setDraft } from "../factory-drafts.ts"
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
      await latestRead(reqRef, {
        read: () => readYaml(api, activeRef, draftNow),
        done: ({ files, text: read, edited }) => {
          setFiles(files)
          setText(read)
          if (!edited && selected === "factory.yaml") setFileContent(read.content)
          if (forceDisk) clearDraft(key)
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

/** The text an edit starts from: the unsaved one, the shown one, or the file when none was read yet. */
async function loadedYaml(
  { api, activeRef }: FactorySource,
  yaml: FactoryYaml,
  definition: DefinitionFile,
): Promise<YamlText> {
  const cached = getDraft(yamlDraftKey(activeRef))
  if (cached) return draftText(cached)
  if (yaml.content) return { content: yaml.content, digest: yaml.digest }
  const { content, digest, files } = await api.readFile(activeRef, "factory.yaml")
  yaml.setText({ content, digest })
  definition.setFiles(files)
  return { content, digest }
}

/** The edits of factory.yaml: typed in the editor, or one value changed from the Config panel. */
export function useYamlEdits(
  source: FactorySource,
  yaml: FactoryYaml,
  definition: DefinitionFile,
  detail: FactoryDetail,
) {
  const { api, activeRef, setError } = source
  const key = yamlDraftKey(activeRef)
  const draft = getDraft(key)

  function type(next: string) {
    yaml.stopReading()
    yaml.setText((shown) => ({ ...shown, content: next }))
    setDraft(key, { content: next, baseDigest: draft?.baseDigest ?? yaml.digest })
  }

  /** Puts a change of one value into the unsaved text. */
  async function stage(change: (content: string) => string, failed: string) {
    try {
      const loaded = await loadedYaml(source, yaml, definition)
      const content = change(loaded.content)
      yaml.setText({ content, digest: loaded.digest })
      setDraft(key, { content, baseDigest: loaded.digest })
    } catch (err) {
      setError(errorWords(err, failed))
    }
  }

  async function commit(): Promise<YamlSaveResult> {
    const { content, baseDigest } = getDraft(key) ?? { content: yaml.content, baseDigest: null }
    const saved = await api.commitDraft({
      ref: activeRef,
      baseTreeDigest: detail.treeDigest,
      files: [{ relPath: "factory.yaml", expectedDigest: baseDigest ?? yaml.digest, content }],
    })
    if ("conflict" in saved) return saved
    clearDraft(key)
    detail.setTreeDigest(saved.treeDigest)
    detail.setSpec(saved.spec)
    detail.setReadiness((prev) => (prev ? { ...prev, gitVisibility: saved.gitVisibility } : prev))
    // Refresh the digest so a second save never fails on a stale expected digest.
    const latest = await api.readFile(activeRef, "factory.yaml").catch(() => null)
    if (latest) yaml.setText({ content: latest.content, digest: latest.digest })
    return { saved: true }
  }

  function discard() {
    clearDraft(key)
    void yaml.load(true)
  }

  return { dirty: draft !== undefined, type, stage, commit, discard }
}

export type YamlEdits = ReturnType<typeof useYamlEdits>
