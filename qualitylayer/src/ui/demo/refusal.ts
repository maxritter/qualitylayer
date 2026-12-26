// What the demo refuses, in the words the App shows. A refusal is told by its name and the answer reads the
// words here, so no answer repeats what an unexpected error says.

const WORDS = {
  "board-action": "Choose a board action.",
  "board-changed": "The board changed. Reopen the idea and retry.",
  "canvas-changed": "Reload the demo to continue.",
  "canvas-history": "There are no more changes in that direction.",
  "canvas-project": "Open a local project to work with saved selections and Product records.",
  "delete-active": "Archive the idea before deleting it.",
  "delete-linked": "Remove dependent links first.",
  "delete-unconfirmed": "Confirm deletion first.",
  "dependency-cycle": "That dependency creates a cycle.",
  "feedback-empty": "Provide feedback or a note.",
  "feedback-moved": "That feedback has already moved.",
  "feedback-some-moved": "Some feedback has already moved.",
  "idea-empty": "Provide an outcome.",
  "idea-unknown": "Choose an existing idea or workflow task.",
  "workflow-unlinked": "Choose a linked workflow.",
} as const

export class DemoRefusal extends Error {
  constructor(readonly refusal: keyof typeof WORDS) {
    super(WORDS[refusal])
  }
}

/** The words for something the demo threw: a refusal's own, and one fixed sentence for anything else. */
export const refusalWords = (reason: unknown): string =>
  reason instanceof DemoRefusal ? WORDS[reason.refusal] : "Open a project to use this action."
