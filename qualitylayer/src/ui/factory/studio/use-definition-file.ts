// The files of the factory's folder, and the one Definition shows.
import { useCallback, useRef, useState } from "react"
import { errorWords } from "../factory-format.ts"
import { latestRead } from "./latest-read.ts"
import type { FactorySource } from "./use-factory-detail.ts"
import { useFactoryReset } from "./use-factory-reset.ts"

export function useDefinitionFile({ api, activeRef, setError }: FactorySource) {
  const [files, setFiles] = useState<readonly string[]>([])
  const [selected, setSelected] = useState("factory.yaml")
  const [content, setContent] = useState("")
  const [loading, setLoading] = useState(false)
  const reqRef = useRef(0)

  useFactoryReset(activeRef, () => {
    reqRef.current += 1
    setSelected("factory.yaml")
    setFiles([])
    setContent("")
    setLoading(false)
  })

  const open = useCallback(
    async (relPath: string) => {
      setSelected(relPath)
      await latestRead(reqRef, {
        read: () => api.readFile(activeRef, relPath),
        done: (file) => {
          setContent(file.content)
          setFiles(file.files)
        },
        failed: (err) => setError(errorWords(err, `Could not read ${relPath}.`)),
        setLoading,
      })
    },
    [activeRef, api, setError],
  )

  return { files, setFiles, selected, content, setContent, loading, open }
}

export type DefinitionFile = ReturnType<typeof useDefinitionFile>
