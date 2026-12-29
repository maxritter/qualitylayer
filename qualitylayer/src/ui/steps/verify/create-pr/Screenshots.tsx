// The result page's screenshots in the pull request: the description shows them where they stand; here is
// how many go out, who can see them, and leaving them out.

import { ImageIcon, ImageOffIcon } from "lucide-react"
import type { ReactElement } from "react"
import { Segmented } from "../../../Segmented.tsx"
import { plural } from "../../../timeline/parts.tsx"

const CHOICES = [
  { id: "include" as const, label: "Include", icon: <ImageIcon aria-hidden="true" /> },
  { id: "leave" as const, label: "Leave out", icon: <ImageOffIcon aria-hidden="true" /> },
]

export function Screenshots({
  count,
  included,
  onInclude,
  disabled,
}: {
  /** How many the description still names. */
  count: number
  included: boolean
  onInclude: (included: boolean) => void
  disabled: boolean
}): ReactElement | null {
  if (count === 0) return null
  return (
    <section className="cpr-pictures" data-testid="cpr-screenshots" aria-label="Screenshots">
      <div>
        <span>{plural(count, "screenshot")}</span>
        <Segmented
          value={included ? "include" : "leave"}
          options={CHOICES.map((choice) => ({ ...choice, disabled }))}
          onChange={(choice) => onInclude(choice === "include")}
          label="Screenshots in the pull request"
          size="sm"
        />
      </div>
      <p>
        {included ? (
          <>
            Everyone who can read the repository can see them. They go to a branch of their own,{" "}
            <code>pr-assets/…</code>, not into the change.
          </>
        ) : (
          "They stay on this computer."
        )}
      </p>
    </section>
  )
}
