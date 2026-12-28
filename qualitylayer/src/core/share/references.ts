// What a page, a style or a script names as its other files, read from its text. A name a script puts
// together while it runs cannot be read: it is reported instead.

import { type Span, spansOf } from "../spans.ts"
import { isPage, isScript, isStyle } from "./paths.ts"

/** An address as it is written. `own`: seen from the file itself, never from the page that loads it. */
export type Reference = Span & { text: string; own: boolean }

const ADDRESS =
  /(?<=[\s"'/.])(?:src|href|poster|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+))/gi
const SET = /(?<=[\s"'])(?:imagesrcset|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
const STYLE = /(?:@import\s+(?=["'])|\burl\(\s*)(?:"([^"]*)"|'([^']*)'|([^()\s"']+))/gi
const IMPORT =
  /(?:\bfrom|\bimport|\b(?:import|require)\s*\()\s*(?:"([^"\n]*)"|'([^'\n]*)'|`([^`$\n]*)`)/g
const FETCH =
  /\b(?:fetch|importScripts|new\s+(?:Worker|SharedWorker|URL))\s*\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|`([^`$\n]*)`)/g
/** The same calls with anything but a finished name in them. */
const COMPUTED =
  /\b(?:import|fetch|importScripts|new\s+(?:Worker|SharedWorker))\s*\(\s*(?:[^\s"'`)]|`[^`$]*\$)/

function found(text: string, pattern: RegExp, own: boolean): Reference[] {
  return [...text.matchAll(pattern)].flatMap((match) => {
    const said = match[1] ?? match[2] ?? match[3]
    if (!said) return []
    // The address stands at the end of what was matched, with at most its closing mark behind it.
    const from = match.index + match[0].lastIndexOf(said)
    return [{ text: said, from, to: from + said.length, own }]
  })
}

/** Each picture of a set: `a.png 1x, b.png 2x`. */
const inSets = (html: string): Reference[] =>
  found(html, SET, true).flatMap(({ text, from }) =>
    [...text.matchAll(/(?:^|,)\s*([^\s,]+)/g)].map((match) => {
      const said = match[1] ?? ""
      const at = from + match.index + match[0].length - said.length
      return { text: said, from: at, to: at + said.length, own: true }
    }),
  )

const inScript = (code: string): Reference[] => [
  ...found(code, IMPORT, true),
  ...found(code, FETCH, false),
  ...found(code, ADDRESS, false),
]

const scriptsOf = (html: string): Span[] => spansOf(html, /<script(?=[\s>])/i, "</script")

function inPage(html: string): Reference[] {
  const notes = spansOf(html, /<!--/, "-->")
  const scripts = scriptsOf(html).flatMap(({ from, to }) =>
    [IMPORT, FETCH].flatMap((pattern) =>
      found(html.slice(from, to), pattern, true).map((each) => ({
        ...each,
        from: each.from + from,
        to: each.to + from,
      })),
    ),
  )
  const all = [
    ...found(html, ADDRESS, true),
    ...inSets(html),
    ...found(html, STYLE, true),
    ...scripts,
  ]
  let at = 0
  // What a note of the page mentions is not loaded.
  return all
    .sort((a, b) => a.from - b.from)
    .filter(({ from }) => {
      while ((notes[at]?.to ?? Number.POSITIVE_INFINITY) <= from) at++
      return from < (notes[at]?.from ?? Number.POSITIVE_INFINITY)
    })
}

/** Every file `text` names, in the order they stand; none for data and pictures. */
export function referencesIn(path: string, text: string): Reference[] {
  if (isPage(path)) return inPage(text)
  if (isStyle(path)) return found(text, STYLE, true)
  return isScript(path) ? inScript(text).sort((a, b) => a.from - b.from) : []
}

/** Whether a script in it loads something whose name is only known while it runs. */
export function loadsByComputedName(path: string, text: string): boolean {
  if (isScript(path)) return COMPUTED.test(text)
  return isPage(path) && scriptsOf(text).some(({ from, to }) => COMPUTED.test(text.slice(from, to)))
}
