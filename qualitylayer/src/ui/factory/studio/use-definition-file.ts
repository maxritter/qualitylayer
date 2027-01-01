// The files of the factory's folder, the one Definition shows, and what the person wrote into them.
import { useCallback, useRef, useState } from "react"
import { errorWords } from "../factory-format.ts"
import { latestRead } from "./latest-read.ts"
import type { FactorySource } from "./use-factory-detail.ts"
import { useFactoryReset } from "./use-factory-reset.ts"

export function useDefinitionFile({ api, activeRef, setError }: FactorySource) {
  const [files, setFiles] = useState<readonly string[]>([])
  const [selected, setSelected] = useState("factory.yaml")
  const [content, setContent] = useState("")
  const [digest, setDigest] = useState("")
  const [loading, setLoading] = useState(false)
  /** Texts not saved yet, by file. */
  const [edits, setEdits] = useState<Readonly<Record<string, string>>>({})
  const [saving, setSaving] = useState(false)
  const reqRef = useRef(0)

  useFactoryReset(activeRef, () => {
    reqRef.current += 1
    setSelected("factory.yaml")
    setFiles([])
    setContent("")
    setEdits({})
    setLoading(false)
  })

  const open = useCallback(
    async (relPath: string) => {
      setSelected(relPath)
      await latestRead(reqRef, {
        read: () => api.readFile(activeRef, relPath),
        done: (file) => {
          setContent(file.content)
          setDigest(file.digest)
          setFiles(file.files)
        },
        failed: (err) => setError(errorWords(err, `Could not read ${relPath}.`)),
        setLoading,
      })
    },
    [activeRef, api, setError],
  )

  const edit = (text: string | null) =>
    setEdits(({ [selected]: _before, ...others }) =>
      text === null || text === content ? others : { ...others, [selected]: text },
    )

  /** Writes the shown file; `true` once it is on disk. An inherited one becomes the factory's own. */
  async function save(baseTreeDigest: string): Promise<boolean> {
    const text = edits[selected]
    if (text === undefined) return false
    setSaving(true)
    try {
      const file = { relPath: selected, expectedDigest: digest, content: text }
      const saved = await api.commitDraft({ ref: activeRef, baseTreeDigest, files: [file] })
      if ("conflict" in saved) {
        setError(`${selected} changed on disk since you opened it. Discard your edit to see it.`)
        return false
      }
      edit(null)
      await open(selected)
      return true
    } catch (cause) {
      setError(errorWords(cause, `Could not save ${selected}.`))
      return false
    } finally {
      setSaving(false)
    }
  }

  return {
    ...{ files, setFiles, selected, content, setContent, loading, open },
    ...{ edited: edits[selected], edit, save, saving },
  }
}

export type DefinitionFile = ReturnType<typeof useDefinitionFile>
