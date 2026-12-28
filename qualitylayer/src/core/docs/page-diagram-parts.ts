// What a drawn diagram says about its parts, read from the Mermaid text: which part a shape is, what kind of
// thing it stands for, whose colour it takes, and the author's line about it. The page's own script
// (artifact/diagram-clicks.ts) opens a part with it.

/** What an author wrote about each part, `%% store: Keeps every card.` or `%% 2: …` for the second message of
 * a sequence. Mermaid and GitHub read these lines as comments. */
export function partNotes(source: string): Map<string, string> {
  const notes = new Map<string, string>()
  for (const line of source.split("\n")) {
    const text = line.trim()
    const colon = text.indexOf(":")
    if (!text.startsWith("%%") || colon === -1) continue
    const part = text.slice(2, colon).trim()
    const words = text.slice(colon + 1).trim()
    if (/^[\w-]+$/.test(part) && words !== "") notes.set(part, words)
  }
  return notes
}

const KINDS: Record<string, string> = { "[(": "store", "([": "end", "((": "end", "{": "ask" }

/** A flowchart's shape says what a part is: kept data, a question, or where it begins and ends. */
export function partKinds(source: string): Map<string, string> {
  const first = source.split("\n").find((line) => line.trim() !== "" && !/^\s*%%/.test(line)) ?? ""
  if (!/^\s*(?:flowchart|graph)\b/.test(first)) return new Map()
  const bare = source.replace(/"[^"\n]*"/g, "")
  return new Map(
    [...bare.matchAll(/(?<![\w-])([\w-]+)(\[\(|\(\[|\(\(|\{)/g)].map(
      ([, part = "", shape = ""]) => [part, KINDS[shape] ?? ""],
    ),
  )
}

const attr = (tag: string, name: string): string =>
  new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? ""

const quoted = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")

/** How many colours take turns: groups and those who take part in a sequence. */
const TONES = 5
const toneOf = (at: number) => String((at % TONES) + 1)

type Marks = Record<string, string | undefined>

const withMarks = (tag: string, marks: Marks): string => {
  const written = Object.entries(marks)
    .flatMap(([name, value]) => (value ? [` data-ql-${name}="${quoted(value)}"`] : []))
    .join("")
  const end = tag.endsWith("/>") ? "/>" : ">"
  return `${tag.slice(0, -end.length).trimEnd()}${written}${end}`
}

const NODE = /-(flowchart|state|entity|classId)-(.+)-\d+$/

/** What the marks of one drawing are read from. */
type Drawing = {
  id: string
  notes: Map<string, string>
  kinds: Map<string, string>
  /** The colour of each one who takes part in a sequence. */
  speakers: Map<string, string>
  groups: number
  messages: number
}

function nodeMarks({ kinds, notes }: Drawing, tag: string): Marks {
  const [, diagram, part = "_end"] = NODE.exec(attr(tag, "id")) ?? []
  if (/_(?:start|end)$/.test(part)) return {}
  return { part, kind: diagram === "entity" ? "store" : kinds.get(part), note: notes.get(part) }
}

function groupMarks(drawing: Drawing, tag: string): Marks {
  const part = attr(tag, "id").slice(drawing.id.length + 1)
  drawing.groups += 1
  return { part, tone: toneOf(drawing.groups - 1), note: drawing.notes.get(part) }
}

function messageMarks(drawing: Drawing, tag: string): Marks {
  drawing.messages += 1
  const step = String(drawing.messages)
  return { step, tone: drawing.speakers.get(attr(tag, "data-from")), note: drawing.notes.get(step) }
}

function speakerMarks({ speakers, notes }: Drawing, tag: string): Marks {
  const part = attr(tag, "data-id")
  return { part, tone: speakers.get(part), note: notes.get(part) }
}

const MARKS: Record<string, (drawing: Drawing, tag: string) => Marks> = {
  node: nodeMarks,
  cluster: groupMarks,
  participant: speakerMarks,
  message: messageMarks,
  "life-line": ({ speakers }, tag) => ({ tone: speakers.get(attr(tag, "data-id")) }),
}

/** The drawing with each part's name, kind, colour and note on its own element. */
export function markParts(svg: string, source: string): string {
  const drawing: Drawing = {
    id: attr(/<svg\b[^>]*>/.exec(svg)?.[0] ?? "", "id"),
    notes: partNotes(source),
    kinds: partKinds(source),
    speakers: new Map(
      [...svg.matchAll(/<g\b[^>]*>/g)]
        .filter(([tag]) => attr(tag, "data-et") === "participant")
        .map(([tag]) => [
          attr(tag, "data-id"),
          toneOf(Number(attr(tag, "id").split("-").at(-1)) || 0),
        ]),
    ),
    groups: 0,
    messages: 0,
  }
  return svg.replace(/<(?:g|line|path)\b[^>]*>/g, (tag) => {
    const [first = ""] = attr(tag, "class").split(/\s+/)
    const marks = MARKS[first] ?? MARKS[attr(tag, "data-et")]
    return marks === undefined ? tag : withMarks(tag, marks(drawing, tag))
  })
}
