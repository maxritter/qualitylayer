// The result page's screenshots in the pull request: which ones go out, where they go, and leaving them out.

import { ImageIcon, ImageOffIcon } from "lucide-react"
import type { ReactElement } from "react"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import { Segmented } from "../../../Segmented.tsx"
import { BLANK } from "../../evidence-pictures.ts"

const CHOICES = [
  { id: "include" as const, label: "Include", icon: <ImageIcon aria-hidden="true" /> },
  { id: "leave" as const, label: "Leave out", icon: <ImageOffIcon aria-hidden="true" /> },
]

export function Screenshots({
  pictures,
  sources,
  place,
  included,
  onInclude,
  disabled,
}: {
  /** The ones the description still names. */
  pictures: NonNullable<PublishFacts["pictured"]>["pictures"]
  sources: ReadonlyMap<string, string>
  place: string
  included: boolean
  onInclude: (included: boolean) => void
  disabled: boolean
}): ReactElement | null {
  if (pictures.length === 0) return null
  return (
    <section className="cpr-block" data-testid="cpr-screenshots" aria-label="Screenshots">
      <h3>
        <ImageIcon size={14} aria-hidden="true" />
        Screenshots
        <span className="ml-auto">
          <Segmented
            value={included ? "include" : "leave"}
            options={CHOICES.map((choice) => ({ ...choice, disabled }))}
            onChange={(choice) => onInclude(choice === "include")}
            label="Screenshots in the pull request"
            size="sm"
          />
        </span>
      </h3>
      {included ? (
        <>
          <ul className="cpr-shots">
            {pictures.map(({ file, label }) => (
              <li key={file}>
                <img src={sources.get(file) ?? BLANK} alt={label} title={label} />
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">
            They go to a branch of their own in {place}, <code>pr-assets/…</code>, not into the
            change. Everyone who can read that repository can see them.
          </p>
        </>
      ) : null}
    </section>
  )
}
