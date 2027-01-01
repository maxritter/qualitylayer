// The one change request the demo carries out: a limit on how long an order waits for the bank. Asked for by a mark
// on the page, a comment, a message or Request changes, the page is drawn again with it and the earlier one is kept.

export const asksForWaitLimit = (words: string): boolean =>
  /\bwait limit\b|\bforever\b|\bgive up\b|\b(two|2) hours\b/i.test(words)

/** How long the drawing takes in the demo, in milliseconds. */
export const REDRAW_MS = 4000

/** What any other request for the Plan is answered with. */
export const ONLY_THE_WAIT_LIMIT =
  "This demonstration runs no agent. It changes the page for one request: a limit on how long an order waits."

export const WAIT_LIMIT_ANSWER =
  "Changed the page: after two hours without the bank the order is cancelled, nothing is charged and the customer gets an email. Compare shows what moved."
