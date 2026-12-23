// What proves a Done means point, as a small mark at its row's right (Workflow model: Done means): a
// test, a screenshot or the person. The Plan shows what it promises; Verify shows the promise, and
// beside it the kind it got where that differs.

import { ArrowRightIcon, CameraIcon, FlaskConicalIcon, UserRoundIcon } from "lucide-react"
import type { ProofKind } from "../../../core/docs/proof-kind.ts"
import { kindWords } from "../../../core/proof-words.ts"

const MARKS = {
  test: { word: "Test", Icon: FlaskConicalIcon },
  screenshot: { word: "Screenshot", Icon: CameraIcon },
  you: { word: "You", Icon: UserRoundIcon },
} as const

function Kinds({ kinds }: { kinds: readonly ProofKind[] }) {
  return kinds.map((kind) => {
    const { word, Icon } = MARKS[kind]
    return (
      <span key={kind} data-kind={kind}>
        <Icon className="size-3.5" aria-hidden="true" />
        <span className="pl-proof-word">{word}</span>
      </span>
    )
  })
}

export function ProofMark({
  promised,
  got,
}: {
  promised: readonly ProofKind[]
  /** What proved it, when that is not what was promised. */
  got?: readonly ProofKind[]
}) {
  const proven = got === undefined ? "" : `, proven by ${kindWords(got)}`
  return (
    <span
      className="pl-proofs"
      data-testid="proof-kind"
      title={`Planned: proven by ${kindWords(promised)}${proven}`}
    >
      <Kinds kinds={promised} />
      {got !== undefined ? (
        <>
          <ArrowRightIcon className="size-3" role="img" aria-label="proven by" />
          <Kinds kinds={got} />
        </>
      ) : null}
    </span>
  )
}
