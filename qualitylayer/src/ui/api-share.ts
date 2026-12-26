// Share and Open shared, as the App calls them. The types are the server's own.

import type { ExportFile } from "../core/export/types.ts"
import { SHARED_PLAN_FILE } from "../core/interaction-docs/attachment-rules.ts"
import type {
  OpenedShare,
  OpenShared,
  ShareLink,
  SharePreview,
  ShareReason,
  ShareState,
} from "../core/share/types.ts"
import type { ArtifactWhere } from "./api.ts"
import { ApiError, call } from "./http.ts"

/** What is shared: an artifact's file, or a task's page by its step or its factory's own stage. */
export type SharePlace = { where: ArtifactWhere; file: string } | { task: string; step: string }

const enc = encodeURIComponent

function shareUrl(place: SharePlace): string {
  if ("task" in place) return `/api/tasks/${enc(place.task)}/share/${enc(place.step)}`
  const { where, file } = place
  const scope = where.scope === "task" ? "tasks" : "projects"
  return `/api/${scope}/${enc(where.id)}/artifacts/${enc(file)}/share`
}

/** Gathering a large page or making its link takes longer than any other request of the App. */
const LONG_MS = 150_000
const sent = (body: unknown, signal?: AbortSignal): RequestInit => ({
  body: JSON.stringify(body),
  signal: signal ?? AbortSignal.timeout(LONG_MS),
})

export const shareApi = {
  /** The link of a page, whether the page changed since, what a link would hold and what to look at first. */
  state: (place: SharePlace, signal?: AbortSignal) =>
    call<ShareState>(shareUrl(place), { signal: signal ?? AbortSignal.timeout(LONG_MS) }),

  /** Makes a link to the page as it is now; one made before stays until it ends. */
  link: (place: SharePlace, { password, comments }: { password?: string; comments: boolean }) =>
    call<ShareState & { link: ShareLink }>(shareUrl(place), {
      method: "POST",
      ...sent({ comments, ...(password ? { password } : {}) }),
    }),

  /** The whole page as an HTML file that QualityLayer opens again: Export's HTML, all pages. */
  file: (place: SharePlace, comments: boolean, signal?: AbortSignal) =>
    call<ExportFile>(`${shareUrl(place)}/file`, { method: "POST", ...sent({ comments }, signal) }),
}

export const openSharedApi = {
  /** Reads a link; nothing is written. `password` once the page asked for it. */
  lookAtLink: (link: string, password?: string, signal?: AbortSignal) =>
    call<SharePreview>("/api/shared/preview", {
      method: "POST",
      ...sent({ link, ...(password ? { password } : {}) }, signal),
    }),

  /** Reads a file the person chose or dropped; nothing is written. */
  lookAtFile: (file: Blob, signal?: AbortSignal) =>
    call<SharePreview>("/api/shared/preview", {
      method: "POST",
      headers: { "content-type": "text/html" },
      body: file,
      signal: signal ?? AbortSignal.timeout(LONG_MS),
    }),

  /** The page of a preview, for the frame artifacts are shown in. */
  page: async (ticket: string) =>
    (await call<{ html: string }>(`/api/shared/page?ticket=${enc(ticket)}`)).html,

  /** A shared plan as the file New task starts from, with everything that came with it. */
  planFile: async (ticket: string) => {
    const { html } = await call<{ html: string }>(`/api/shared/file?ticket=${enc(ticket)}`)
    return new File([html], SHARED_PLAN_FILE, { type: "text/html" })
  },

  /** Opens what was looked at, as the person chose. */
  open: (asked: OpenShared) =>
    call<OpenedShare>("/api/shared/open", { method: "POST", ...sent(asked) }),
}

/** Why a share was refused, for a form to react to; null for any other failure. */
export function shareReason(cause: unknown): ShareReason | null {
  if (!(cause instanceof ApiError) || cause.code !== "share_refused") return null
  return (cause.detail as { reason?: ShareReason } | undefined)?.reason ?? "refused"
}
