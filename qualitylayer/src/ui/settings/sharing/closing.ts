// Links whose deletion ShipStatic took and whose address still opened: asked about until it is closed.

import { useEffect } from "react"
import { shareLinksApi } from "../../api-share.ts"

const FIRST_LOOK_MS = 2_000
const LOOK_AGAIN_MS = 15_000
/** A few minutes; the next opening of the page looks again. */
const LOOKS = 12

/** Whether its address is closed by now; no answer counts as not yet. */
const isGone = (id: string): Promise<boolean> =>
  shareLinksApi.remove(id, { several: true }).then(
    ({ gone }) => gone,
    () => false,
  )

/** Which of these are closed by now, asked one after the other while somebody waits for it. */
async function closedOf(ids: readonly string[], live: () => boolean): Promise<readonly string[]> {
  const closed: string[] = []
  for (const id of ids) {
    if (!live()) break
    if (await isGone(id)) closed.push(id)
  }
  return closed
}

/** Asks about these links until they are gone or the looks are used up; the answer stops it. */
function watchClosing(ids: readonly string[], drop: (ids: readonly string[]) => void): () => void {
  let live = true
  let looks = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = async () => {
    looks++
    const closed = await closedOf(ids, () => live)
    if (!live) return
    // Dropping some starts a new watch over the rest.
    if (closed.length > 0) drop(closed)
    else wait()
  }
  const wait = () => {
    if (looks >= LOOKS) return
    // Nobody watches a hidden window: the turn passes without asking.
    timer = setTimeout(
      () => (document.hidden ? wait() : void look()),
      looks === 0 ? FIRST_LOOK_MS : LOOK_AGAIN_MS,
    )
  }
  wait()
  return () => {
    live = false
    clearTimeout(timer)
  }
}

/** Looks again whether these still open, while they are on show; `drop` has to stay the same. */
export function useClosing(ids: readonly string[], drop: (ids: readonly string[]) => void): void {
  const key = ids.join(" ")
  useEffect(() => (key === "" ? undefined : watchClosing(key.split(" "), drop)), [key, drop])
}
