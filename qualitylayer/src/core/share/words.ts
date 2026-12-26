// A title or a line someone else wrote, before it is shown or stored: one line, no control or
// direction marks that would make it read as something else.

const HIDDEN = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/gu

export const oneLine = (text: string, max: number): string =>
  text.replace(HIDDEN, " ").replace(/\s+/g, " ").trim().slice(0, max).trim()

/** Words over several lines; line ends stay, everything hidden goes. */
export const plainWords = (text: string, max: number): string =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(HIDDEN, " ").trimEnd())
    .join("\n")
    .trim()
    .slice(0, max)
