// The cap on the extra: what the Plan of the usage-billing task says once the person asked for it. The result has it
// when the approved Plan had it. `source/build.ts` writes it into the pictures of the built screens.

const CAP: Record<string, string> = {
  decided:
    " The extra ends at 50 % above the limit. After that the API answers 429, which means too many requests.",
  screen: " At 225,000 requests it answers 429 until the month ends.",
  mark: '<span class="mark end" data-cap="225000" style="left:90%"><b>429</b>225,000</span>',
}

/** A part with two versions: `<!--with-cap-->…<!--without:…-->`. */
const EITHER = /<!--with-cap-->([\s\S]*?)<!--without:([\s\S]*?)-->/g

/** A page or a screen with the cap in every place it has one. */
export const capped = (html: string): string =>
  html.replace(EITHER, "$1").replace(/<!--cap:([a-z]+)-->/g, (_, place: string) => CAP[place] ?? "")

/** The same page when nobody asked for a cap. */
export const serving = (html: string): string => html.replace(EITHER, "$2")
