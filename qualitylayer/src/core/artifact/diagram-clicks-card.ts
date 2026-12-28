// What the card beside a drawing says about a part (diagram-clicks.ts sends this to the page).

import { type Link, wordsIn } from "./diagram-clicks-links.ts"

export function piece(name: string, look: string, words = ""): HTMLElement {
  const element = document.createElement(name)
  element.className = `ql-dc-${look}`
  element.textContent = words
  return element
}

/** A part's own words: its name, then the quieter lines under it. */
export function rowsOf(part: Element): string[] {
  if (part.getAttribute("data-et") === "participant")
    return [wordsIn(part.querySelectorAll("text"))]
  const label = part.matches(".cluster")
    ? part.querySelector(".cluster-label")
    : (part.querySelector(".label.name, .label-group") ?? part.querySelector(".label"))
  const rows = [...(label?.querySelectorAll(".row") ?? [])].map((row) => wordsIn([row]))
  return rows.length > 0 ? rows : [wordsIn(label ? [label] : [])]
}

export function nameOf(part: Element | null): string {
  return part === null ? "" : rowsOf(part)[0] || (part.getAttribute("data-ql-part") ?? "")
}

export function titled(words: string): HTMLElement {
  const title = piece("div", "title")
  title.append(piece("strong", "name", words))
  return title
}

/** A part's name, what the change does to it, and its file, which opens in Code once it is changed. */
export function headOf(part: Element): HTMLElement[] {
  const [, ...rest] = rowsOf(part)
  const title = titled(nameOf(part))
  for (const mark of ["New", "Changed", "Removed"])
    if (part.classList.contains(mark.toLowerCase()))
      title.append(piece("span", `mark ql-dc-${mark.toLowerCase()}`, mark))
  const lines = rest.map((words) => {
    const file = /^(?:[\w@.-]+\/)*[\w@.-]+\.[a-z][a-z0-9]{0,5}$/i.test(words)
    const line = piece("div", file ? "file" : "more", words)
    if (file) line.setAttribute("data-ql-code", words)
    return line
  })
  return [title, ...lines]
}

export function noteOf(element: Element): HTMLElement[] {
  const note = element.getAttribute("data-ql-note")
  return note === null ? [] : [piece("p", "note", note)]
}

/** One connection of a part, which leads on to the part at its other end. */
export function wayOf(link: Link, part: Element, open: (part: Element) => void): HTMLElement {
  const away = link.from === part
  const other = away ? link.to : link.from
  const row = piece(other === null ? "div" : "button", "way")
  row.append(
    piece("span", "arrow", link.both ? "↔" : away ? "→" : "←"),
    piece("span", "to", nameOf(other)),
  )
  if (link.words !== "") row.append(piece("span", "words", link.words))
  if (other !== null) row.addEventListener("click", () => open(other))
  return row
}

/** Beside the drawing where there is room, so it covers nothing; else beside or under what was clicked. */
export function placeCard(card: HTMLElement, box: DOMRect, drawing: DOMRect): void {
  document.body.append(card)
  const room = document.documentElement.clientWidth - 8
  const { offsetWidth: width, offsetHeight: height } = card
  const beside = [drawing.right + 18, box.right + 14, box.left - 14 - width].find(
    (x) => x > 8 && x + width < room,
  )
  const middle = box.top + box.height / 2 - height / 2
  const inside = Math.max(Math.min(middle, drawing.bottom - height), Math.min(middle, drawing.top))
  const left = beside ?? Math.max(8, Math.min(box.left, room - width))
  const top = beside === undefined ? box.bottom + 12 : inside
  card.style.left = `${Math.round(left + scrollX)}px`
  card.style.top = `${Math.round(Math.max(8, top) + scrollY)}px`
}

/** A dot on a part's corner: the author wrote a line about it. */
export function dotOn(part: Element): void {
  const shape = part.querySelector("rect.actor, .label-container, .outer-path, polygon, rect")
  if (!(shape instanceof SVGGraphicsElement) || !part.hasAttribute("data-ql-note")) return
  const { x, y, width } = shape.getBBox()
  const [moved] = shape.transform.baseVal
  // In a group of its own: the rules for a marked part's shapes leave it alone.
  const group = document.createElementNS("http://www.w3.org/2000/svg", "g")
  const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle")
  dot.setAttribute("class", "ql-dc-dot")
  dot.setAttribute("cx", String(x + width - 9 + (moved?.matrix.e ?? 0)))
  dot.setAttribute("cy", String(y + 9 + (moved?.matrix.f ?? 0)))
  dot.setAttribute("r", "2.5")
  group.append(dot)
  part.append(group)
}

/** Once the drawing is laid out: a page in the App can run before it has any size. */
export function dotsOn(svg: Element): void {
  if (typeof ResizeObserver === "undefined") return
  const laidOut = new ResizeObserver(() => {
    if (svg.getBoundingClientRect().width === 0) return
    laidOut.disconnect()
    for (const part of svg.querySelectorAll(".node[data-ql-note], [data-et=participant]"))
      dotOn(part)
  })
  laidOut.observe(svg)
}
