// The wait limit: what the Plan of the double-charges task says once the person asked for it. The result has it
// when the approved Plan had it. A page or a screen writes both versions where they differ:
// `<!--with-limit-->…<!--without:…-->`.

const EITHER = /<!--with-limit-->([\s\S]*?)<!--without:([\s\S]*?)-->/g

/** After two hours without the bank an order is cancelled and the customer is told. */
export const limited = (html: string): string => html.replace(EITHER, "$1")

/** Nobody asked for a limit: an order waits until the bank is back. */
export const unlimited = (html: string): string => html.replace(EITHER, "$2")
