// Share and Open shared, as the App calls them. The types are the server's own.

import type { ExportFile, ExportInput } from "../core/export/types.ts"
import type {
  OpenedShare,
  OpenShared,
  SharedLink,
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

/** What the person chose for a link; `days: null` keeps it until it is deleted. */
export type NewLink = {
  password?: string
  comments: boolean
  days?: number | null
  /** Names the key that was found and shall go along all the same: `FoundKey`'s own. */
  confirm?: string
  /** The comments the person was shown, as `ShareState` names them. */
  commentsMark?: string
}

export const shareApi = {
  /** The link of a page, whether the page changed since, what a link would hold and what to look at first. */
  state: (place: SharePlace, signal?: AbortSignal) =>
    call<ShareState>(shareUrl(place), { signal: signal ?? AbortSignal.timeout(LONG_MS) }),

  /** Makes a link to the page as it is now; one made before stays until it ends. `days` needs a key. */
  link: (place: SharePlace, { password, comments, days, confirm, commentsMark }: NewLink) =>
    call<ShareState & { link: ShareLink }>(shareUrl(place), {
      method: "POST",
      ...sent({
        comments,
        ...(password ? { password } : {}),
        ...(days === undefined ? {} : { days }),
        ...(confirm ? { confirm } : {}),
        ...(commentsMark ? { commentsMark } : {}),
      }),
    }),

  /** From this computer's records: the comments that came with a page, and its link that still works. */
  received: (place: SharePlace, signal?: AbortSignal) =>
    call<{
      received: NonNullable<ShareState["received"]> | null
      live?: { ends: number | null } | null
      /** The names files had that came with the page and were renamed here. */
      renamed?: string[]
      /** Files an agent takes for instructions that may have come with it and still stand there. */
      unsure?: string[]
      /** The folder the version before stayed in, beside this one. */
      beside?: string
    }>(`${shareUrl(place)}/received`, {
      ...(signal ? { signal } : {}),
    }),

  /** The whole page as an HTML file that QualityLayer opens again: Export's HTML, all pages. */
  file: (
    place: SharePlace,
    { comments, confirm, commentsMark }: Pick<NewLink, "comments" | "confirm" | "commentsMark">,
    signal?: AbortSignal,
  ) =>
    call<ExportFile>(`${shareUrl(place)}/file`, {
      method: "POST",
      ...sent(
        {
          comments,
          ...(confirm ? { confirm } : {}),
          ...(commentsMark ? { commentsMark } : {}),
        },
        signal,
      ),
    }),

  /** Looks for a key in what is about to become any other file: refused as a link is, see `foundKey`. */
  check: (
    { pages, markdown }: Pick<ExportInput, "pages" | "markdown">,
    confirm?: string,
    signal?: AbortSignal,
  ) =>
    call<object>("/api/export/check", {
      method: "POST",
      ...sent(
        {
          pages: pages.map(({ title, html }) => ({ title, html })),
          ...(markdown === undefined ? {} : { markdown }),
          ...(confirm ? { confirm } : {}),
        },
        signal,
      ),
    }),
}

/** The person's own ShipStatic key, masked. */
export type ShareKey = { key: string | null; problem?: string }

const KEY = "/api/share/key"
const LINKS = "/api/share/links"

export const shareKeyApi = {
  read: () => call<ShareKey>(KEY),
  /** ShipStatic is asked first; a key it does not accept is not saved. */
  save: (key: string) => call<ShareKey>(KEY, { method: "PUT", ...sent({ key }) }),
  test: () => call<ShareKey>(`${KEY}/test`, { method: "POST", ...sent({}) }),
  remove: () => call<ShareKey>(KEY, { method: "DELETE" }),
}

export const shareLinksApi = {
  /** Every live link this computer made, the newest first; nothing is asked of ShipStatic. */
  all: () => call<{ key: boolean; links: SharedLink[] }>(LINKS),

  /** The links other computers made with the same key. */
  far: () =>
    call<{ links: SharedLink[] }>(`${LINKS}/far`, { signal: AbortSignal.timeout(LONG_MS) }),

  /** Which links of these pages show an older version. */
  changed: (pages: readonly string[]) =>
    call<{ changed: string[] }>(
      `${LINKS}/changed?${new URLSearchParams(pages.map((page) => ["of", page]))}`,
      { signal: AbortSignal.timeout(LONG_MS) },
    ),

  /** The password of a link this computer made, for the person's own Copy password. */
  password: (id: string) =>
    call<{ password: string }>(`${LINKS}/password?id=${enc(id)}`).then((said) => said.password),

  /** `gone: false`: ShipStatic took it, and the address still opened when it was looked at. */
  remove: (id: string, { several = false }: { several?: boolean } = {}) =>
    call<{ gone: boolean }>(`${LINKS}/delete`, {
      method: "POST",
      ...sent({ id, ...(several ? { several } : {}) }),
    }),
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

  /** The page whole, as the file New task starts from, with everything that came with it. */
  pageFile: async (ticket: string, name: string) => {
    const { html } = await call<{ html: string }>(`/api/shared/file?ticket=${enc(ticket)}`)
    return new File([html], name, { type: "text/html" })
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

/** What looks like a key in a page that was about to leave; `confirm` lets exactly this go along. */
export type FoundKey = { found: { what: string; where: string }[]; confirm: string }

/** The key a share was stopped for; null for any other failure. */
export function foundKey(cause: unknown): FoundKey | null {
  if (shareReason(cause) !== "secret") return null
  const { found = [], confirm = "" } = (cause as ApiError).detail as Partial<FoundKey>
  return { found, confirm }
}
