// The end of the Review workspace's file tree: what it folds until asked.

import type { ReactNode } from "react"

/** What the tree folds until asked: how many there are, whether they are drawn, and the switch. */
export type Fold = { count: number; shown: boolean; toggle: () => void }

const plural = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`)

function FoldLine({ fold, what, children }: { fold: Fold; what: string; children: ReactNode }) {
  if (fold.count === 0) return null
  const verb = fold.shown ? "Hide" : "Show"
  return (
    <span>
      {children} ·{" "}
      <button type="button" className="rw-lnk" aria-label={`${verb} ${what}`} onClick={fold.toggle}>
        {verb}
      </button>
    </span>
  )
}

/** The tree's last words: the generated files and the task's documents it does not list until asked. */
export function TreeFolds({ generated, documents }: { generated: Fold; documents: Fold }) {
  if (generated.count === 0 && documents.count === 0) return null
  return (
    <div className="rw-tf2">
      <FoldLine fold={generated} what="generated files">
        {plural(generated.count, "generated file")} {generated.shown ? "shown" : "folded"}
      </FoldLine>
      <FoldLine fold={documents} what="documents">
        The task's documents are {documents.shown ? "shown" : "not shown"}
      </FoldLine>
    </div>
  )
}
