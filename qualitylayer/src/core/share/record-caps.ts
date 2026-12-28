// How much a project remembers of its shared pages, and what goes first when it is too much.

import { SHARED_PAGES_KEPT, SHARED_PAGES_MAX_BYTES } from "../home-caps.ts"
import type { SharedPage } from "./records.ts"

export const writtenPages = (pages: readonly SharedPage[]): string =>
  `${JSON.stringify({ v: 1, pages }, null, 2)}\n`
const sizeOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

/** Comments that came with a page, given up from the oldest page on until `over` bytes are gone. */
function withoutOldComments(pages: SharedPage[], over: number): SharedPage[] {
  let left = over
  const newest = pages.findIndex(({ received }) => received !== undefined)
  return pages
    .map((page, at) => ({ page, at }))
    .toReversed()
    .map(({ page, at }) => {
      if (left <= 0 || at === newest || !page.received?.comments.length) return page
      left -= sizeOf(page.received.comments)
      return { ...page, received: { ...page.received, comments: [] } }
    })
    .toReversed()
}

/**
 * The pages that fit. A page with a link that works always stays: nobody could find or delete that
 * link without it. So does one from someone else that is still here (`stands`): its comments and its
 * history are nowhere else. Old comments go first, then the oldest pages, the person's own before the
 * others.
 */
export async function withinCaps(
  pages: readonly SharedPage[],
  stands: (page: string) => boolean | Promise<boolean>,
): Promise<SharedPage[]> {
  const theirs = ({ received }: SharedPage) => (received === undefined ? 0 : 1)
  const sorted = [...pages].sort((a, b) => theirs(b) - theirs(a) || b.at - a.at)
  const over = (kept: SharedPage[]) =>
    Buffer.byteLength(writtenPages(kept)) - SHARED_PAGES_MAX_BYTES
  const trimmed = withoutOldComments(sorted, over(sorted))
  let [bytes, count] = [over(trimmed), trimmed.length]
  const gone = new Set<SharedPage>()
  for (const page of trimmed.toReversed()) {
    if (bytes <= 0 && count <= SHARED_PAGES_KEPT) break
    if (page.links.length > 0 || (await stands(page.page))) continue
    gone.add(page)
    bytes -= sizeOf(page)
    count--
  }
  return trimmed.filter((page) => !gone.has(page))
}
