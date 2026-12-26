// What a task gives the previews inside it: its artifacts, the authorized read of their pages and the
// full-size destination. A preview without a host reads through its caller instead.

import { createContext, type ReactNode, useContext } from "react"
import type { Artifact } from "../../core/artifact/format.ts"
import type { PreviewCache } from "./preview-cache.ts"
import type { PreviewAsk } from "./use-preview-ask.ts"

export type ArtifactHostValue = {
  /** The task's artifacts, for the name and the counts. */
  artifacts: Artifact[]
  /** The page for the frame: `artifacts/<name>.html`. */
  load: (file: string) => Promise<string>
  /** Open it full size. */
  open: (file: string, section?: string) => void
  version?: number
  identity?: string
  cache?: PreviewCache
  theme?: "light" | "dark"
  planStill?: (reference: string) => string
  /** Annotate in the preview: point at places and ask the task's planner at them. */
  ask?: PreviewAsk
}

export const ArtifactHost = createContext<ArtifactHostValue | null>(null)

export function ArtifactHostProvider({
  value,
  children,
}: {
  value: ArtifactHostValue | null
  children: ReactNode
}) {
  return <ArtifactHost.Provider value={value}>{children}</ArtifactHost.Provider>
}

/** The title the task's artifacts give a file, when a host around the caller knows it. */
export function useArtifactTitle(file: string): string | undefined {
  const host = useContext(ArtifactHost)
  return host?.artifacts.find((d) => d.file === file || d.pages?.some((p) => p.file === file))
    ?.title
}

/** Lookup an artifact's `<title>` from the task's artifact list by file or key. */
export function useArtifactTitleLookup(): (key: string) => string | undefined {
  const host = useContext(ArtifactHost)
  return (key: string) => {
    const file = key.split("#")[0] ?? key
    const base = file.split("/").pop() ?? file
    return host?.artifacts.find(
      (d) =>
        d.file === file ||
        d.file.endsWith(`/${base}`) ||
        d.pages?.some((p) => p.file === file || p.file.endsWith(`/${base}`)),
    )?.title
  }
}
