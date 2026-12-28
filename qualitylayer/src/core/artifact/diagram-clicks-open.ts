// Opens and closes the card, and lights up what it is about (diagram-clicks.ts sends this to the page).

import {
  dotsOn,
  headOf,
  nameOf,
  noteOf,
  piece,
  placeCard,
  titled,
  wayOf,
} from "./diagram-clicks-card.ts"
import { linksIn, messagesIn } from "./diagram-clicks-links.ts"

type Shown = {
  card: HTMLElement
  /** What was clicked; null while the card is closed. */
  from: Element | null
}

function close(shown: Shown): void {
  for (const svg of document.querySelectorAll("[data-ql-open]")) svg.removeAttribute("data-ql-open")
  for (const lit of document.querySelectorAll("[data-ql-lit]")) lit.removeAttribute("data-ql-lit")
  shown.card.remove()
  shown.from = null
}

type Said = { about: Element; lines: HTMLElement[]; lit: (Element | null)[] }

function show(shown: Shown, svg: Element, { about, lines, lit }: Said): void {
  close(shown)
  shown.card.replaceChildren(...lines)
  shown.from = about
  svg.setAttribute("data-ql-open", "")
  for (const element of lit) element?.setAttribute("data-ql-lit", "")
  placeCard(shown.card, about.getBoundingClientRect(), svg.getBoundingClientRect())
}

/** The parts that stand in a group. */
function partsIn(svg: Element, group: Element): Element[] {
  if (!group.matches(".cluster")) return []
  const box = group.getBoundingClientRect()
  return [...svg.querySelectorAll("[data-ql-part]")].filter((part) => {
    const { top, bottom, left, right } = part.getBoundingClientRect()
    return top >= box.top && bottom <= box.bottom && left >= box.left && right <= box.right
  })
}

function openPart(shown: Shown, svg: Element, part: Element): void {
  const links = linksIn(svg).filter(({ from, to }) => from === part || to === part)
  const ways = piece("div", "ways")
  ways.append(...links.map((link) => wayOf(link, part, (next) => openPart(shown, svg, next))))
  show(shown, svg, {
    about: part,
    lines: [...headOf(part), ...noteOf(part), ...(links.length > 0 ? [ways] : [])],
    lit: [
      part,
      ...partsIn(svg, part),
      ...links.flatMap(({ from, to, shapes }) => [from, to, ...shapes]),
    ],
  })
}

/** One message of a sequence, and the way to the ones before and after it. */
function openStep(shown: Shown, svg: Element, at: number): void {
  const steps = messagesIn(svg)
  const step = steps[at]
  const line = step?.shapes[0]
  if (step === undefined || line === undefined) return
  const go = (words: string, name: string, to: number) => {
    const button = piece("button", "go", words)
    button.setAttribute("aria-label", name)
    button.toggleAttribute("disabled", steps[to] === undefined)
    button.addEventListener("click", () => openStep(shown, svg, to))
    return button
  }
  const walk = piece("div", "walk")
  walk.append(
    go("←", "Step before", at - 1),
    piece("span", "count", `${at + 1} of ${steps.length}`),
    go("→", "Next step", at + 1),
  )
  const title = titled(`${nameOf(step.from)} → ${nameOf(step.to)}`)
  show(shown, svg, {
    about: line,
    lines: [title, piece("p", "note", step.words), ...noteOf(line), walk],
    lit: [step.from, step.to, ...step.shapes],
  })
}

/** Opens what an event is about, a message by its line or its words; false when it is about nothing. */
function openAt(shown: Shown, target: Element): boolean {
  const svg = target.closest("[data-ql-diagram] > svg")
  const part = target.closest("[data-ql-part]")
  if (svg === null) return false
  const at = messagesIn(svg).findIndex(({ shapes }) =>
    shapes.some((shape) => shape.contains(target)),
  )
  if (at >= 0) openStep(shown, svg, at)
  else if (part !== null) openPart(shown, svg, part)
  return at >= 0 || part !== null
}

function hearClicks(shown: Shown): void {
  // A button of the card may be gone by the time the page hears its click, so the card hears it first.
  let onCard = false
  shown.card.addEventListener("click", () => {
    onCard = true
  })
  addEventListener("click", ({ target }) => {
    const again = target instanceof Element && shown.from?.contains(target)
    if (!onCard && target instanceof Element && (again || !openAt(shown, target))) close(shown)
    onCard = false
  })
}

function hearKeys(shown: Shown): void {
  document.addEventListener("keydown", (event) => {
    const { target, key } = event
    if (key === "Escape" && shown.from !== null) {
      event.preventDefault()
      event.stopImmediatePropagation()
      close(shown)
    }
    const part = target instanceof Element && target.matches("[data-ql-part]") ? target : null
    if (part !== null && (key === "Enter" || key === " ") && openAt(shown, part))
      event.preventDefault()
  })
}

function openParts(): void {
  const card = piece("div", "card")
  card.setAttribute("role", "dialog")
  const shown: Shown = { card, from: null }
  for (const part of document.querySelectorAll("[data-ql-diagram] [data-ql-part]")) {
    part.setAttribute("tabindex", "0")
    part.setAttribute("role", "button")
    part.setAttribute("aria-label", nameOf(part))
    part.setAttribute("data-ql-name", nameOf(part))
  }
  for (const svg of document.querySelectorAll("[data-ql-diagram] > svg")) dotsOn(svg)
  hearClicks(shown)
  hearKeys(shown)
}

/** Everything the page needs, `openParts` last: it starts. */
export const OPENING = [
  close,
  show,
  partsIn,
  openPart,
  openStep,
  openAt,
  hearClicks,
  hearKeys,
  openParts,
]
