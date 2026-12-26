// A row of tools that gives up a little more each time it does not fit: `data-fold="1 2 3"` on the row
// names every step taken so far, and the row's styles say what each one hides. Measured from the full
// row each time, because every row has other tools beside another title, and a wider one gets all back.

const runsOver = (row: HTMLElement) => row.scrollWidth > row.clientWidth

/** Folds the row now and whenever its width or its content changes; the returned call ends it. */
export function watchFolds(
  row: HTMLElement,
  most: number,
  full: (row: HTMLElement) => boolean = runsOver,
): () => void {
  const fold = () => {
    const taken: number[] = []
    row.dataset.fold = ""
    while (taken.length < most && full(row)) {
      taken.push(taken.length + 1)
      row.dataset.fold = taken.join(" ")
    }
  }
  fold()
  const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fold)
  size?.observe(row)
  const content = new MutationObserver(fold)
  content.observe(row, { childList: true, subtree: true, characterData: true })
  return () => {
    size?.disconnect()
    content.disconnect()
    delete row.dataset.fold
  }
}
