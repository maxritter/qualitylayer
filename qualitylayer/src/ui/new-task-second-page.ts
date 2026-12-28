// A web page given to New task is what the task starts from. A second one never takes its place by
// itself: the person says whether it does, or stands beside it as a reference.

const isPage = (file: File): boolean => /\.html$/i.test(file.name)

export type SecondPage = {
  /** The page that waits for an answer, or null. */
  file: File | null
  /** No page is there any more: this one can be what the task starts from. */
  only: boolean
  replace: () => void
  attach: () => void
}

/** Nothing leaves the card while a page waits: it would go without that page. */
export const waitsFor = ([page]: readonly File[]): string | null =>
  page === undefined ? null : `Say what ${page.name} is for.`

export function pickedPages({
  waiting,
  setWaiting,
  startsFrom,
  reading,
  takes,
  read,
  attach,
}: {
  /** The pages that wait, kept with the unfinished request. */
  waiting: readonly File[]
  setWaiting: (change: (before: File[]) => File[]) => void
  /** The task has a page to start from already. */
  startsFrom: boolean
  /** A page is being read to start from. */
  reading: boolean
  /** Off where a page is an attachment like any other: a person's own plan, a chat. */
  takes: boolean
  read: (page: File) => void
  attach: (files: File[]) => void
}): { pick: (files: Iterable<File>) => void; second: SecondPage } {
  const pick = (picked: Iterable<File>) => {
    const files = [...picked]
    if (!takes) return attach(files)
    const pages = files.filter(isPage)
    const rest = files.filter((file) => !isPage(file))
    if (rest.length > 0) attach(rest)
    const [first, ...more] = pages
    if (first === undefined) return
    if (startsFrom || reading || waiting.length > 0)
      return setWaiting((before) => [...before, ...pages])
    read(first)
    setWaiting(() => more)
  }
  const [file = null] = waiting
  const settle = (act: (page: File) => void) => () => {
    if (file === null) return
    setWaiting((before) => before.slice(1))
    act(file)
  }
  return {
    pick,
    second: {
      file: reading ? null : file,
      only: !startsFrom,
      replace: settle(read),
      attach: settle((page) => attach([page])),
    },
  }
}
