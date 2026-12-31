// A reviewer's answer goes into the task's folder and onto its pages. Antigravity and Codex link the files
// they name to where those lie on this computer: an address nobody else can open, long enough to push
// the finding itself out of a line.

const FENCE = "```"

/** Where the bracket at `from` closes, with one more pair inside at most (`app/[id]/page.tsx`); -1 without. */
function closing(text: string, from: number, [open, close]: readonly [string, string]): number {
  let depth = 0
  for (let at = from; at < text.length; at++) {
    const char = text[at] as string
    if (char === "\n" || (open === "(" && char === " ")) return -1
    if (char === open) depth++
    if (char === close) depth--
    if (depth === 0) return at
    if (depth > 2) return -1
  }
  return -1
}

/** The name a link had, with the line its address points to unless it says one itself. */
function named(name: string, address: string): string {
  const [path = "", hash = ""] = address.split("#L")
  const line = hash === "" ? path.split(":")[1] : hash
  const number = Number.parseInt(line ?? "", 10)
  if (Number.isNaN(number) || /[: L]\d+(?:-\d+)?[)`]?$/.test(name)) return name
  return name.endsWith("`") ? `${name.slice(0, -1)}:${number}\`` : `${name}:${number}`
}

function linksOut(text: string): string {
  let out = ""
  let at = 0
  for (let start = text.indexOf("["); start !== -1; start = text.indexOf("[", at)) {
    const end = closing(text, start, ["[", "]"])
    const last = end !== -1 && text[end + 1] === "(" ? closing(text, end + 1, ["(", ")"]) : -1
    const target = text.slice(end + 2, last)
    const address = target.startsWith("file://") ? target.slice(7) : target
    // `handlers[i](/x/)` is code, not a link.
    const link = last !== -1 && address.startsWith("/") && !/[\w)\]]/.test(text[start - 1] ?? "")
    out += text.slice(at, start) + (link ? named(text.slice(start + 1, end), address) : "[")
    at = link ? last + 1 : start + 1
  }
  return out + text.slice(at)
}

/** The text with each link to a local file as the name it had; a code block stays as it is. */
export const withoutLocalLinks = (text: string): string =>
  text
    .split(FENCE)
    .map((part, at) => (at % 2 === 1 ? part : linksOut(part)))
    .join(FENCE)
