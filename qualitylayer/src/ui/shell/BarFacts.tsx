// What is known for the decision, or how far the agents are: as many facts as fit, the rest one click
// away, and under the row what a click on one shows. A page keeps what changes no decision under itself
// (BehindPage.tsx).

import { type RefObject, useRef, useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { byWeight, countThatFits, type Fact, factWords, REST, restLabel } from "./bar-facts.ts"
import { type PageFact, useTaskBar } from "./bar-slots.tsx"
import { useMeasured, widthsIn } from "./use-measured.ts"

type Shown = Fact & { opens: boolean }

const Words = ({ fact: { icon: Icon, strong, words } }: { fact: Fact }) => (
  <>
    {Icon ? <Icon aria-hidden="true" /> : null}
    {strong ? <b>{strong}</b> : null}
    <span>{words}</span>
  </>
)

function One({
  fact,
  expanded,
  onPick,
}: {
  fact: Shown
  expanded?: boolean
  onPick?: (fact: Shown) => void
}) {
  const shared = { className: "tb-fact", "data-tone": fact.tone, "data-fact": fact.key }
  if (!fact.opens && fact.open === undefined)
    return (
      <span {...shared} title={fact.title}>
        <Words fact={fact} />
      </span>
    )
  return (
    <button
      type="button"
      {...shared}
      title={fact.title}
      aria-expanded={fact.opens ? expanded : undefined}
      onClick={() => onPick?.(fact)}
    >
      <Words fact={fact} />
    </button>
  )
}

function Rest({
  facts,
  shown,
  onPick,
}: {
  facts: readonly Shown[]
  shown: number
  onPick: (fact: Shown) => void
}) {
  const [open, setOpen] = useState(false)
  if (facts.length === 0) return null
  const { words, name } = restLabel(shown, facts.length)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="tb-fact tb-rest"
            aria-label={name}
            title={facts.map(factWords).join(", ")}
            data-testid="more-facts"
          />
        }
      >
        {words}
      </PopoverTrigger>
      <PopoverContent align="start" className="tb-rest-list">
        {facts.map((fact) => (
          <One
            key={fact.key}
            fact={fact}
            onPick={(picked) => {
              setOpen(false)
              onPick(picked)
            }}
          />
        ))}
      </PopoverContent>
    </Popover>
  )
}

/** What a click on a fact opens. The page draws into it, so it stays the page's own (bar-slots.tsx). */
function Panel({ box, fact }: { box: RefObject<HTMLElement | null>; fact: Shown | undefined }) {
  const { open, panel } = useTaskBar()
  return (
    <Popover
      open={fact !== undefined}
      onOpenChange={(next, { event }) => {
        // A click on another fact changes what is open; it does not close it first.
        if (next || (event.target instanceof Node && box.current?.contains(event.target))) return
        open.set(null)
      }}
    >
      <PopoverContent
        anchor={box}
        align="start"
        collisionPadding={12}
        className="tb-fact-panel"
        aria-label={fact ? factWords(fact) : undefined}
        data-testid="fact-panel"
      >
        <div ref={panel.set}>{fact?.panel}</div>
      </PopoverContent>
    </Popover>
  )
}

/** The room there is and the least the problems need; a row nobody has measured yet shows all. */
function useFit(count: number, urgent: number) {
  const box = useRef<HTMLSpanElement | null>(null)
  const ruler = useRef<HTMLSpanElement | null>(null)
  const [fit, setFit] = useState({ fits: count, least: 0 })
  useMeasured(box, null, () => {
    const widths = widthsIn(ruler.current)
    const room = box.current?.clientWidth ?? 0
    const least = widths.slice(0, urgent).reduce((a, b) => a + b, 0)
    const fits = room === 0 ? count : countThatFits(widths, room)
    setFit((was) => (was.fits === fits && was.least === least ? was : { fits, least }))
  })
  return { box, ruler, ...fit }
}

const fromPage = (fact: PageFact): Shown => fact
const given = (fact: Fact): Shown => ({ ...fact, opens: fact.panel !== undefined })

export function BarFacts({ facts = [] }: { facts?: readonly Fact[] | undefined }) {
  const bar = useTaskBar()
  const all = byWeight([
    ...facts.map(given),
    ...bar.facts
      .use()
      .filter(({ behind }) => behind !== true)
      .map(fromPage),
  ])
  const urgent = all.filter((fact) => fact.tone !== undefined).length
  const { box, ruler, fits, least } = useFit(all.length, urgent)
  const openKey = bar.open.use()
  const shown = all.slice(0, Math.max(fits, urgent))
  const rest = all.slice(shown.length)
  const pick = (fact: Shown) => {
    fact.open?.()
    if (fact.opens) bar.open.set(openKey === fact.key ? null : fact.key)
  }
  const minWidth = urgent > 0 ? least + (all.length > urgent ? REST : 0) : undefined
  return (
    <span className="tb-facts" ref={box} style={{ minWidth }} data-testid="task-facts">
      <span className="tb-ruler" ref={ruler} aria-hidden="true" inert>
        {all.map((fact) => (
          <One key={fact.key} fact={fact} />
        ))}
      </span>
      {shown.map((fact) => (
        <One key={fact.key} fact={fact} expanded={openKey === fact.key} onPick={pick} />
      ))}
      <Rest facts={rest} shown={shown.length} onPick={pick} />
      <Panel box={box} fact={all.find(({ key, opens }) => opens && key === openKey)} />
    </span>
  )
}
