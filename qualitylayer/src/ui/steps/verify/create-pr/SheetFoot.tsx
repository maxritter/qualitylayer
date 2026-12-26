// The end of the Create pull request sheet: leave it, take the draft along, or click it through.

import { CopyIcon, ExternalLinkIcon, RotateCcwIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import { writeClipboardText } from "../../../clipboard.ts"

const HOSTS = {
  github: "GitHub",
  gitlab: "GitLab",
  bitbucket: "Bitbucket",
  other: "the repository",
}

export function SheetFoot({
  facts,
  busy,
  canGo,
  again,
  handOver,
  words,
  draft,
  close,
  go,
}: {
  facts: PublishFacts
  busy: boolean
  canGo: boolean
  again: boolean
  /** The App does not open the request, or could not: the draft can be taken along. */
  handOver: boolean
  /** What the click does; empty when only the draft is left to hand over. */
  words: string
  draft: string
  close: () => void
  go: () => void
}) {
  const copy = async () => {
    if (await writeClipboardText(draft)) toast.success("Copied the title and description")
    else toast.error("Not copied", { description: "Select the text and copy it yourself." })
  }
  const web = facts.how === "copy" ? facts.destination.web : null
  return (
    <footer className="cpr-foot">
      <Button variant="ghost" size="sm" disabled={busy} onClick={close}>
        {words === "" ? "Close" : "Cancel"}
      </Button>
      {handOver ? (
        <Button
          variant={words === "" ? "default" : "outline"}
          size="sm"
          data-testid="cpr-copy"
          onClick={() => void copy()}
        >
          <CopyIcon aria-hidden="true" />
          Copy draft
        </Button>
      ) : null}
      {web ? (
        <Button
          variant="outline"
          size="sm"
          data-testid="cpr-open-host"
          render={<a href={web} target="_blank" rel="noopener noreferrer" />}
        >
          Open {HOSTS[facts.destination.provider]}
          <ExternalLinkIcon aria-hidden="true" />
        </Button>
      ) : null}
      {words === "" ? null : (
        <Button size="sm" disabled={!canGo} data-testid="push-and-create-pr" onClick={go}>
          {again ? <RotateCcwIcon aria-hidden="true" /> : null}
          {busy ? "Working…" : words}
        </Button>
      )}
    </footer>
  )
}
