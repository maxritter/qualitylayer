// Older QualityLayer versions wrote an 8-digit hash in zero-width characters into emitted text.
// Nothing writes it any more; texts from those versions are read without it.

const ZERO = "​" // a 0 bit
const ONE = "‌" // a 1 bit
const OPEN = "⁠‍"
const CLOSE = "‍⁠"
const DIGITS = 8

const MARK = new RegExp(`${OPEN}([${ZERO}${ONE}]{${DIGITS * 4}})${CLOSE}`, "g")

/** The text without any mark: what a person reads. */
export function unmarked(text: string): string {
  return text.replace(MARK, "")
}
