// Deleting several links, one after the other, so it can be watched and stopped. What went wrong is
// said once for all of them; what still works stays chosen.

import type { SharedLink } from "../../../core/share/types.ts"

/** The links that can be deleted: made with the key, and not on their way out already. */
export const selectableIds = (links: readonly SharedLink[]): string[] =>
  links.filter(({ deletable, deleting }) => deletable && !deleting).map(({ id }) => id)

export type Deleting = { done: number; of: number }
export type Deleted = {
  gone: string[]
  /** Accepted by ShipStatic, and still open when it was looked at. */
  slow: string[]
  left: string[]
  stopped: boolean
  /** Why the last one was not deleted, as the server said it. */
  why: string | null
}

type Outcome = { gone: boolean }

/** The next one would be refused for the same reason: a key that is not accepted, a server that asks to wait. */
type EndsAll = (cause: unknown) => boolean

export async function deleteLinks(
  links: readonly SharedLink[],
  {
    remove,
    endsAll,
    reasonOf,
    onProgress,
    stopped,
  }: {
    remove: (id: string) => Promise<Outcome>
    endsAll: EndsAll
    reasonOf: (cause: unknown) => string
    onProgress: (now: Deleting) => void
    stopped: () => boolean
  },
): Promise<Deleted> {
  const gone: string[] = []
  const slow: string[] = []
  let why: string | null = null
  for (const [at, { id }] of links.entries()) {
    if (stopped()) break
    onProgress({ done: at, of: links.length })
    try {
      const said = await remove(id)
      const to = said.gone ? gone : slow
      to.push(id)
    } catch (cause) {
      why = reasonOf(cause)
      if (endsAll(cause)) break
    }
  }
  const left = links.map(({ id }) => id).filter((id) => !gone.includes(id) && !slow.includes(id))
  return { gone, slow, left, why, stopped: left.length > 0 && stopped() }
}
