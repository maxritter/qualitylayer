// The end of the Create pull request sheet: where the click stands, leaving it, and one filled button that
// always does the next thing.

import type { ReactElement, ReactNode } from "react"
import { Button } from "@/components/ui/button"

/** The next thing: a click. */
export type Move = {
  icon?: ReactNode
  words: string
  testId: string
  disabled?: boolean
  /** The page it opens: then it is a link, though the click itself decides when that opens. */
  href?: string | null
  onClick: () => void
}

function MoveButton({ move, quiet }: { move: Move; quiet?: boolean }) {
  const { icon, words, testId, disabled, href, onClick } = move
  const look = {
    size: "sm" as const,
    variant: quiet ? ("outline" as const) : ("default" as const),
    disabled,
    "data-testid": testId,
    onClick,
  }
  if (!href)
    return (
      <Button {...look}>
        {icon}
        {words}
      </Button>
    )
  return (
    <Button
      {...look}
      nativeButton={false}
      render={<a href={href} target="_blank" rel="noopener noreferrer" />}
      onClick={(event) => {
        event.preventDefault()
        onClick()
      }}
    >
      {icon}
      {words}
    </Button>
  )
}

export function SheetFoot({
  children,
  move,
  finished,
  busy,
  untouched,
  close,
}: {
  /** The steps. */
  children: ReactNode
  move: Move
  /** Nothing is left to do here but `move` once more. */
  finished: boolean
  busy: boolean
  /** Nothing was committed or pushed yet, so leaving takes nothing back. */
  untouched: boolean
  close: () => void
}): ReactElement {
  return (
    <footer className="cpr-foot">
      {children}
      <div>
        {finished ? (
          <>
            <MoveButton move={move} quiet />
            <Button size="sm" onClick={close}>
              Done
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" size="sm" disabled={busy} onClick={close}>
              {untouched ? "Cancel" : "Close"}
            </Button>
            <MoveButton move={move} />
          </>
        )}
      </div>
    </footer>
  )
}
