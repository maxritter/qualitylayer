import { MoreHorizontalIcon } from "lucide-react"
import { createContext, type KeyboardEvent, type ReactNode, useState } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ActionSlot } from "../../kit/action-slot.ts"

export type GalleryTab = {
  id: string
  icon: ReactNode
  label: string
  panel: ReactNode
}

/** Where a figure card's panel puts its caption: under the card. */
export const FigureBelow = createContext<HTMLElement | null>(null)

/**
 * A named screen as a figure card: its icon and name top left, its actions top right (the preview's
 * age, Designed or Built, and the square button that opens it in its card), the picture under them;
 * a caption stands under the card.
 */
export function FigureCard({
  tab,
  shown,
  hideTitle = false,
}: {
  tab: GalleryTab
  shown: boolean
  hideTitle?: boolean
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [below, setBelow] = useState<HTMLElement | null>(null)
  return (
    <>
      <div className="gal-fig" data-testid="figure-card">
        <div className={`gal-fig-head${hideTitle ? " gal-fig-head-actions-only" : ""}`}>
          {hideTitle ? null : (
            <span className="gal-solo">
              {tab.icon}
              <span className="gal-tab-label">{tab.label}</span>
            </span>
          )}
          <span className="gal-act" ref={setSlot} />
        </div>
        <FigureBelow.Provider value={below}>
          <ActionSlot.Provider value={{ element: slot, shown }}>{tab.panel}</ActionSlot.Provider>
        </FigureBelow.Provider>
      </div>
      <div className="gal-fig-below" ref={setBelow} />
    </>
  )
}

export function MoreTabsMenu({
  rest,
  current,
  inRest,
  focusStop,
  tabId,
  buttonRef,
  onMove,
  onChoose,
}: {
  rest: readonly GalleryTab[]
  current: GalleryTab | undefined
  inRest: boolean
  focusStop: string
  tabId: string
  buttonRef: (node: HTMLButtonElement | null) => void
  onMove: (event: KeyboardEvent) => void
  onChoose: (id: string) => void
}) {
  if (rest.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={buttonRef}
        type="button"
        role="tab"
        id={tabId}
        aria-selected={inRest}
        tabIndex={focusStop === "more" ? 0 : -1}
        onKeyDown={onMove}
      >
        <MoreHorizontalIcon className="size-[13px]" aria-hidden="true" />
        <span className="gal-tab-label">
          {inRest && current ? `More · ${current.label}` : "More"}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="gal-more">
        {rest.map((tab) => (
          <DropdownMenuItem key={tab.id} onClick={() => onChoose(tab.id)}>
            {tab.icon}
            {tab.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function GalleryPanels({
  tabs,
  seen,
  current,
  inRest,
  named,
  tabId,
  panelId,
}: {
  tabs: readonly GalleryTab[]
  seen: ReadonlySet<string>
  current: GalleryTab | undefined
  inRest: boolean
  named: boolean
  tabId: (id: string) => string
  panelId: (id: string) => string
}) {
  return (
    <>
      {tabs.map((tab) => {
        const isCurrent = tab.id === current?.id
        if (!seen.has(tab.id) && !isCurrent) return null
        return (
          <div
            key={tab.id}
            className="gal-p"
            role="tabpanel"
            id={panelId(tab.id)}
            aria-labelledby={isCurrent && inRest ? tabId("more") : tabId(tab.id)}
            hidden={!isCurrent}
          >
            {named ? <FigureCard tab={tab} shown={isCurrent} hideTitle={!inRest} /> : tab.panel}
          </div>
        )
      })}
    </>
  )
}
