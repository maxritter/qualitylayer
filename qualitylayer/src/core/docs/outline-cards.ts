import { ownValue } from "../own-value.ts"
import { designNames, extractPaths } from "./outline-paths.ts"
import type { CardLine, OutlineTask } from "./outline-types.ts"

// The bullet is optional: agents also write a card's labels as plain bold lines.
const LABEL = /^(\s*)((?:[-*] )?)\*\*([^*:]+):\*\*\s*((?:\S.*)?)$/

/** One label of a task card: `- **Files:** …`, its value and the bullets nested under it. */
type CardField = { name: string; value: string; items: string[] }

function appendContinuation(last: CardField, text: string): void {
  const bullet = text.match(/^\s*[-*] (.+)$/)
  if (bullet !== null) {
    last.items.push((bullet[1] ?? "").trim())
    return
  }
  const more = text.trim()
  if (last.items.length > 0) last.items[last.items.length - 1] += ` ${more}`
  else last.value = `${last.value} ${more}`.trim()
}

/**
 * The labels of a card. A label starts at the card's label indent; a deeper bullet belongs to the
 * label above it, and a deeper line that is neither a label nor a bullet continues the text above it.
 * Under a label written without a bullet, a bullet at the label's own indent belongs to it too.
 */
function cardFields(lines: CardLine[]): CardField[] {
  const fields: CardField[] = []
  let labelIndent: number | null = null
  let last: CardField | null = null
  let plain = false
  for (const { text } of lines) {
    if (text.trim() === "") continue
    const indent = text.length - text.trimStart().length
    const label = text.match(LABEL)
    if (label !== null && (labelIndent === null || indent <= labelIndent)) {
      labelIndent = indent
      plain = label[2] === ""
      last = {
        name: (label[3] ?? "").trim().toLowerCase(),
        value: (label[4] ?? "").trim(),
        items: [],
      }
      fields.push(last)
      continue
    }
    const continuesPlainBullet = plain && indent === labelIndent && /^\s*[-*] /.test(text)
    if (last !== null && (indent > (labelIndent ?? 0) || continuesPlainBullet)) {
      appendContinuation(last, text)
    }
  }
  return fields
}

/** What a card says, as an `OutlineTask` holds it: the fields of every label found. */
type CardFacts = Pick<
  OutlineTask,
  | "objective"
  | "files"
  | "filesRaw"
  | "testFirst"
  | "dod"
  | "design"
  | "labels"
  | "owner"
  | "userAction"
  | "role"
  | "readOnly"
  | "redCheck"
>

function parseTestFirstField(joined: string): OutlineTask["testFirst"] {
  // `**Test first:** **Trivial:** …` is the exemption written twice: a Trivial card.
  const nested = joined.match(/^\*\*(Trivial|Qualification):\*\*\s*((?:\S.*)?)$/i)
  if (nested === null) return { kind: "test", text: joined }
  return {
    kind: (nested[1] ?? "").toLowerCase() === "trivial" ? "trivial" : "qualification",
    text: (nested[2] ?? "").trim(),
  }
}

type FieldApplier = (card: CardFacts, value: string, items: string[], joined: string) => void

const CARD_FIELD_APPLIERS: Record<string, FieldApplier> = {
  objective: (card, value) => {
    card.objective = value
  },
  files: (card, _value, _items, joined) => {
    card.filesRaw = joined
    card.files = extractPaths(joined)
  },
  "read only": (card, _value, _items, joined) => {
    card.readOnly = extractPaths(joined)
  },
  "test first": (card, _value, _items, joined) => {
    card.testFirst = parseTestFirstField(joined)
  },
  trivial: (card, _value, _items, joined) => {
    card.testFirst = { kind: "trivial", text: joined }
  },
  qualification: (card, _value, _items, joined) => {
    card.testFirst = { kind: "qualification", text: joined }
  },
  "red check": (card, value) => {
    card.redCheck = value
  },
  owner: (card, value) => {
    if (!/^user\b/i.test(value)) return
    card.owner = "User"
    const action = value.replace(/^user\b[\s:—–-]*/i, "").trim()
    if (action !== "") card.userAction = action
  },
  "user action": (card, value) => {
    card.userAction = value
  },
  role: (card, value) => {
    card.role = value.toLowerCase().split(/\s/)[0] ?? ""
  },
  design: (card, _value, _items, joined) => {
    card.design = designNames(joined)
  },
  "done when": (card, value, items) => {
    card.dod = [value, ...items].filter((d) => d !== "")
  },
}

export function cardFacts(lines: CardLine[]): CardFacts {
  const card: CardFacts = {
    objective: "",
    files: [],
    filesRaw: "",
    testFirst: null,
    dod: [],
    design: [],
    labels: [],
  }
  for (const { name, value, items } of cardFields(lines)) {
    const joined = [value, ...items].filter((part) => part !== "").join(" ")
    card.labels.push(name)
    ownValue(CARD_FIELD_APPLIERS, name)?.(card, value, items, joined)
  }
  return card
}
