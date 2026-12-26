// Which artifact a preview shows, who reads its page and where Open full size leads.

import type { Artifact } from "../../core/artifact/format.ts"
import { parseArtifactReference } from "../../core/artifact/reference.ts"
import type { Api } from "../api.ts"
import type { PreviewScreenEntry } from "./ArtifactPreviewDialog.tsx"
import type { ArtifactHostValue } from "./artifact-host.tsx"

/** The fence's path as an artifact's file: `artifacts/x.html` as it is, a bare name under artifacts/. */
export const artifactFileOf = (path: string): string =>
  parseArtifactReference(path)?.file ?? (path.startsWith("artifacts/") ? path : `artifacts/${path}`)

export type ArtifactPreviewProps = {
  /** The artifact's name, as the Plan's `ql:artifact <name>` gives it: `artifacts/<name>.html`. */
  name?: string
  /** Or its path: `artifacts/<name>.html`. */
  path?: string
  /** The task it belongs to, and the App's API to read the page by (when no host is around it). */
  task?: { id: string; api: Pick<Api, "artifactPage"> }
  /** Open full size; without it, the host's Open (or none). */
  onOpen?: () => void
  /** Without a host or a task: how the page is read (raw; drawn at the default width). */
  load?: (name: string) => Promise<string>
  /** The caller's stable standalone read context; ignored when a host or task owns the read. */
  loadScope?: (name: string) => Promise<string>
  /** The name to show when no host knows the artifact. */
  title?: string
  /** The artifact's facts when the caller has them (its name, update, comments). */
  artifact?: Artifact | null
  /** Optional sibling Plan Interface screens for `< k / N >` dialog paging. */
  screens?: readonly PreviewScreenEntry[]
  /** The exact Plan reference whose idle preview can use its retained picture. */
  planReference?: string
}

export function previewLoaderOf(
  host: ArtifactHostValue | null,
  task: ArtifactPreviewProps["task"],
  load: ArtifactPreviewProps["load"],
): ((file: string) => Promise<string>) | null {
  if (host?.load) return host.load
  if (task !== undefined)
    return (f: string) => task.api.artifactPage({ scope: "task", id: task.id }, f)
  if (load !== undefined) return (f: string) => load(f.replace(/^artifacts\//, ""))
  return null
}

export function previewOpenAction(args: {
  onOpen: (() => void) | undefined
  host: ArtifactHostValue | null
  artifact: Artifact | null
  referenceScope: string | undefined
  file: string
  section: string | undefined
}): (() => void) | null {
  if (args.onOpen !== undefined) return args.onOpen
  if (args.host === null) return null
  if (args.artifact === null && args.referenceScope !== "project") return null
  const { host, file, section } = args
  return () => (section ? host.open(file, section) : host.open(file))
}

export function resolvePreviewTarget(
  props: Pick<ArtifactPreviewProps, "name" | "path" | "artifact" | "task" | "loadScope">,
  host: ArtifactHostValue | null,
) {
  const path = props.path ?? `artifacts/${props.name ?? ""}.html`
  const reference = parseArtifactReference(path)
  const file = artifactFileOf(path)
  const artifact =
    props.artifact ??
    host?.artifacts.find((d) => d.file === file || d.pages?.some((page) => page.file === file)) ??
    null
  const identity = host?.identity ?? props.task?.id ?? "standalone"
  const scope = host === null && props.task === undefined ? props.loadScope : undefined
  return { path, reference, section: reference?.section, file, artifact, identity, scope }
}

export type PreviewTarget = ReturnType<typeof resolvePreviewTarget>
