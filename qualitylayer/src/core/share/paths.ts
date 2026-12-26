// Which files travel with a page, by name. The rule is the same when they are sent and when they are
// opened: a name nobody on either side has to think about.

import { extname } from "node:path"
import { LASTING_CONFIG, plainRel } from "../artifact/format.ts"

const TEXT = new Set(
  ".html .htm .css .js .mjs .cjs .jsx .ts .tsx .json .svg .md .txt .csv .xml .webmanifest".split(
    " ",
  ),
)
const BINARY = new Set(
  ".png .jpg .jpeg .gif .webp .avif .ico .bmp .woff .woff2 .ttf .otf .mp4 .webm .mp3 .wav".split(
    " ",
  ),
)

export const isTextFile = (path: string): boolean => TEXT.has(extname(path).toLowerCase())

/** The kinds of file a page is made of. Anything else in its folder stays where it is. */
export const travels = (path: string): boolean =>
  isTextFile(path) || BINARY.has(extname(path).toLowerCase())

/** Windows opens these as devices, whatever comes after the dot. */
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i
const FORBIDDEN = '<>:"|?*'

function plainPart(part: string): boolean {
  if (part.length > 120 || DEVICE.test(part) || /[. ]$/.test(part)) return false
  return ![...part].some(
    (char) => FORBIDDEN.includes(char) || char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
  )
}

const DEPTH_MAX = 12

/** A path inside the page's own folder that every system stores as it is written. */
export function sharedPath(path: string): boolean {
  const parts = path.split("/")
  if (!plainRel(path) || parts.length > DEPTH_MAX || !parts.every(plainPart)) return false
  return path.toLowerCase() !== LASTING_CONFIG && travels(path)
}

/** Two names a Mac or Windows would store as one file have the same key. */
export const pathKey = (path: string): string => path.normalize("NFC").toLowerCase()

/** What a design is stored as. A page beside it is a copy drawn from these. */
export const DESIGN_FILE =
  /^(?:(?:design|tokens|fixtures)\.json|(?:components|flows|screens)\/[^/]+\.json)$/
