// Shown once to someone who comes from a version before 16, on Home (App Model: factories-intro): their
// work goes on as it was, on Standard with the settings they had, and what the other factories are for.
import {
  ArrowRightIcon,
  BugIcon,
  ExternalLinkIcon,
  GitPullRequestIcon,
  PackageIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
} from "lucide-react"
import { Fragment, useRef, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { FLOW_STEPS } from "../../core/flow.ts"
import { StepGlyph } from "../shell/StepTrack.tsx"
import "./factories-intro.css"

/** The announcement of factories: what is new, and what stays the same. */
export const STORY_URL = "https://qualitylayer.dev/blog/software-factories-as-code"

/** A few of the built-in factories, each with the work it is made for. */
const EXAMPLES = [
  { name: "Bugfix", text: "Proves the bug before anything changes", Icon: BugIcon },
  {
    name: "Security hardening",
    text: "Threat plan, scans, a separate audit",
    Icon: ShieldCheckIcon,
  },
  { name: "Pull request review", text: "Draft comments, nothing posted", Icon: GitPullRequestIcon },
] as const

export function FactoriesIntro({
  onSeen,
  onLook,
}: {
  /** Kept for good, however the person closes it. */
  onSeen: () => void
  /** Opens the Factories page. */
  onLook: () => void
}) {
  const [open, setOpen] = useState(true)
  const primary = useRef<HTMLButtonElement>(null)
  const close = () => {
    setOpen(false)
    onSeen()
  }
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent
        className="fin gap-[18px] p-6 sm:max-w-[580px]"
        initialFocus={primary}
        data-testid="factories-intro"
      >
        <header className="fin-head">
          <DialogTitle>New: software factories</DialogTitle>
          <DialogDescription>
            Your work goes on as before, on Standard, with the settings you had.
          </DialogDescription>
        </header>
        <div className="fin-std">
          <span className="fin-ic" aria-hidden="true">
            <PackageIcon size={18} />
          </span>
          <div>
            <b>Standard</b>
            <span className="fin-steps">
              {FLOW_STEPS.map((step, index) => (
                <Fragment key={step.id}>
                  {index > 0 ? <i aria-hidden="true" /> : null}
                  <span>
                    <StepGlyph step={step.id} className="size-3.5" />
                    {step.label}
                  </span>
                </Fragment>
              ))}
            </span>
          </div>
          <span className="fin-tag">Your default</span>
        </div>
        <section aria-labelledby="fin-more">
          <h3 id="fin-more">When a task needs another path, pick a factory made for it</h3>
          <ul className="fin-list">
            {EXAMPLES.map(({ name, text, Icon }) => (
              <li key={name}>
                <Icon size={16} aria-hidden="true" />
                <b>{name}</b>
                <span>{text}</span>
              </li>
            ))}
            <li>
              <SlidersHorizontalIcon size={16} aria-hidden="true" />
              <b>Your own</b>
              <span>Your stages, who works in each, and what waits for you</span>
            </li>
          </ul>
        </section>
        <footer className="fin-foot">
          <a className="q-link" href={STORY_URL} target="_blank" rel="noopener noreferrer">
            Read the story
            <ExternalLinkIcon size={13} aria-hidden="true" />
          </a>
          <button type="button" className="q-btn quiet" onClick={close}>
            Not now
          </button>
          <button
            type="button"
            className="q-btn primary"
            ref={primary}
            onClick={() => {
              close()
              onLook()
            }}
          >
            See the factories
            <ArrowRightIcon size={15} aria-hidden="true" />
          </button>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
