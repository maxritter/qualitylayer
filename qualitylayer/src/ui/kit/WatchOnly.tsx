// A browser paired without the key may read, never decide. Its buttons say so before a click.
import type { ReactNode } from "react"
import { WATCH_ONLY } from "../../core/watch-only.ts"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../components/ui/tooltip.tsx"
import { useOptionalRuns } from "../run-context.tsx"

/** Whether this browser may only watch; false until the App has said. */
export const useWatchOnly = (): boolean => useOptionalRuns()?.support?.canConfigure === false

/** Disabled buttons with their reason on hover and focus. */
export function WatchOnlyHint({ on, children }: { on: boolean; children: ReactNode }) {
  if (!on) return children
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a disabled button takes no focus, its reason has to
            <fieldset className="ir-plan-approve-target" aria-label={WATCH_ONLY} tabIndex={0} /> // NOSONAR — keyboard users reach the reason here
          }
        >
          {children}
        </TooltipTrigger>
        <TooltipContent>{WATCH_ONLY}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
