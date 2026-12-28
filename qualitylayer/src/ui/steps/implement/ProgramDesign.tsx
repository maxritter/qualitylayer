// The technical part of a build: how the agents shaped the code, one closed fold.

import { ChevronsDownUpIcon, ChevronsUpDownIcon, SplitIcon, WrenchIcon } from "lucide-react"
import { useState } from "react"
import { Disclosure } from "../../kit/Fold.tsx"
import { DocReader } from "../../reader/DocReader.tsx"
import type { StepLive } from "../../step-page/live.ts"
import { sectionId } from "../../step-page/sections.ts"
import { IconPart } from "./heads.tsx"

const TITLE = "Program design"
const nowhere = () => Promise.reject(new Error("Not available"))

export function ProgramDesign({ text, live }: { text: string; live: StepLive | undefined }) {
  const parts = [...text.matchAll(/^### (.+)$/gm)].map((found) => found[1])
  const [open, setOpen] = useState(false)
  const Toggle = open ? ChevronsDownUpIcon : ChevronsUpDownIcon
  return (
    <IconPart
      title="Technical"
      icon={WrenchIcon}
      action={
        <button
          type="button"
          className="q-btn quiet xs"
          aria-pressed={open}
          onClick={() => setOpen(!open)}
        >
          <Toggle className="size-3" aria-hidden="true" />
          {open ? "Hide details" : "Details"}
        </button>
      }
    >
      <Disclosure
        className="pl-tf"
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
        data-fold={TITLE}
        summaryProps={{ id: sectionId(TITLE), tabIndex: -1 }}
        head={
          <>
            <SplitIcon className="size-3.5 ol-fold-icon" aria-hidden="true" />
            <b>{TITLE}</b>
            {parts.length > 0 ? <span className="q-disc-n">{parts.length}</span> : null}
            <span className="pl-tf-gist">{parts[0]}</span>
          </>
        }
      >
        <div className="pl-tf-body">
          <DocReader
            bare
            unfolded
            markdown={text}
            theme={live?.theme ?? "light"}
            loadArtifact={live?.loadArtifact ?? nowhere}
          />
        </div>
      </Disclosure>
    </IconPart>
  )
}
