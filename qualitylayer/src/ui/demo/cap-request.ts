// The one change request the demo carries out: a cap on the extra. Asked for by a mark on the page, a comment,
// a message or Request changes, the page is drawn again with it and the earlier one is kept.

export const asksForCap = (words: string): boolean =>
  /overage|runaway|\bcap(ped)?\b|\bceiling\b|\bno end\b/i.test(words)

/** How long the drawing takes in the demo, in milliseconds. */
export const REDRAW_MS = 4000

/** What any other request for the Plan is answered with. */
export const ONLY_THE_CAP =
  "This demonstration runs no agent. It changes the page for one request: a cap on the extra."

export const CAP_ANSWER =
  "Changed the page: the extra ends at 50 % above the limit. At 225,000 requests the API answers 429 until the month ends, and Compare shows what moved."
