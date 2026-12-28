// What New task says while something shared is filled in: a design is applied somewhere, a review is
// fixed, a result goes on. Words beside it are optional: the page is a request of its own.

import { type SharedNoun, sharedNoun } from "../core/share/page-nouns.ts"
import type { SharePreview } from "../core/share/types.ts"
import { SHARED } from "./new-task-copy.tsx"

const WORDS: Record<SharedNoun, { ask: string; placeholder: string }> = {
  design: {
    ask: "Where and how should this be applied?",
    placeholder:
      "Optional: on the checkout page, for returning customers. Keep today’s form for new ones.",
  },
  review: {
    ask: "What should be fixed?",
    placeholder: "Optional: without words, the agent plans all of it.",
  },
  result: {
    ask: "What should come next?",
    placeholder: "Optional: what to change or add to this result.",
  },
  page: {
    ask: "What should be built from this?",
    placeholder: "Optional: without words, the agent asks you.",
  },
  plan: { ask: SHARED.ask, placeholder: SHARED.placeholder },
}

export const pageWords = (preview: SharePreview) => WORDS[sharedNoun(preview)]
