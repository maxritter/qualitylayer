// happy-dom lays nothing out: every size is zero and nothing scrolls. A test that needs a box to
// scroll, or to stop scrolling, says how large its content is and how much of it shows.

type Sizes = { content: number; shown: number }

const SIDES = ["scrollHeight", "clientHeight"] as const

/** Gives the boxes `selector` finds these heights, with `overflow: auto`. Returns how to change or end it. */
export function layOutScroll(selector: string, sizes: Sizes) {
  const now = { ...sizes }
  const style = document.createElement("style")
  style.textContent = `${selector} { overflow-x: auto; overflow-y: auto }`
  document.head.append(style)
  const before = SIDES.map((side) => Object.getOwnPropertyDescriptor(HTMLElement.prototype, side))
  for (const side of SIDES)
    Object.defineProperty(HTMLElement.prototype, side, {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.matches(selector)) return 0
        return side === "scrollHeight" ? now.content : now.shown
      },
    })
  return {
    resize: (next: Partial<Sizes>) => Object.assign(now, next),
    [Symbol.dispose]() {
      style.remove()
      SIDES.forEach((side, at) => {
        const descriptor = before[at]
        if (descriptor) Object.defineProperty(HTMLElement.prototype, side, descriptor)
        else Reflect.deleteProperty(HTMLElement.prototype, side)
      })
    },
  }
}
