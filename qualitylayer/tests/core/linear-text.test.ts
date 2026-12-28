// Text is read once, whatever its length. Each construction here replaced a regular expression that
// tried again from every character; the expression stays below as the reference for what it found.
import { describe, expect, test } from "bun:test"
import { declarationsOf } from "../../src/core/artifact/source-style.ts"
import { splitAsk } from "../../src/core/confirm-ask.ts"
import { dashedName } from "../../src/core/dashed-name.ts"
import { classicMermaid } from "../../src/core/diagram-drawing-page.ts"
import { headingSlug } from "../../src/core/docs/anchor.ts"
import { noteTasks } from "../../src/core/docs/note-tasks.ts"
import { showMeName } from "../../src/core/docs/visuals.ts"
import { tomlSet } from "../../src/core/install/settings-document.ts"
import { queryPaths, searchWords } from "../../src/core/memory/ranking.ts"
import { meantVerb } from "../../src/core/next/moves.ts"
import { repoIdFrom } from "../../src/core/paths.ts"
import { findingsIn } from "../../src/core/review/another.ts"
import { parseStart } from "../../src/core/task/intake.ts"
import { headline } from "../../src/core/task/review-notes.ts"
import { everyText } from "../helpers/everyText.ts"

const LONG = 200_000

/** The two sides over many texts, compared as one list so a difference names its text. */
function same<T>(texts: Iterable<string>, now: (text: string) => T, before: (text: string) => T) {
  const differing: { text: string; now: T; before: T }[] = []
  for (const text of texts) {
    const pair = { text, now: now(text), before: before(text) }
    if (JSON.stringify(pair.now) !== JSON.stringify(pair.before)) differing.push(pair)
  }
  expect(differing.slice(0, 5)).toEqual([])
}

describe("names", () => {
  const dashed = (text: string, max: number) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, max)
      .replace(/-+$/g, "")

  test("a name keeps its words and single dashes, as before", () => {
    const texts = [...everyText(["a", "B", "7", "-", " ", "é"], 6)]
    same(
      texts,
      (text) => dashedName(text, 4),
      (text) => dashed(text, 4),
    )
    same(
      texts,
      (text) => dashedName(text),
      (text) => dashed(text, LONG),
    )
    same(texts, showMeName, (text) => `show-me-${dashed(text, 40) || "view"}`)
    same(
      everyText(["a", "-", "."], 5),
      (text) => repoIdFrom(`/work/x${text}/.git`).slice(0, -13),
      (text) => dashed(`x${text}`, LONG),
    )
    expect(repoIdFrom("/work/---/.git")).toStartWith("repo-")
  })

  test("a heading's address keeps letters of every script", () => {
    const before = (text: string) =>
      text
        .toLowerCase()
        .replace(/[`*_]/g, "")
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 80)
        .replace(/[\uD800-\uDBFF]$/, "")
    same(everyText(["A", "é", "_", "`", "-", " ", "語"], 5), headingSlug, before)
    same([`${"a".repeat(79)}𝒜b`, `${"a".repeat(79)}  b`, "日本語 の 見出し"], headingSlug, before)
  })

  test("a long run of separators ends", () => {
    expect(dashedName(`a${"-".repeat(LONG)}b`)).toBe("a-b")
    expect(headingSlug(`a${"-".repeat(LONG)}b`)).toBe("a-b")
  })
})

describe("what a person or an agent wrote", () => {
  test("the question a judge's line opens with", () => {
    const before = (text: string) => {
      const line = text.replace(/\s+/g, " ").trim()
      const first = line.match(/^(.{4,}?\?)(?:\s+|$)(.*)$/)
      return first?.[1] === undefined
        ? { ask: null, rest: line }
        : { ask: first[1], rest: (first[2] ?? "").trim() }
    }
    same(everyText(["ab", "?", " ", "\n", "."], 7), splitAsk, before)
    expect(splitAsk(`Does it ${"?x".repeat(LONG)}`).ask).toBeNull()
  })

  test("a typed start", () => {
    const old = (text: string) => {
      const match = text.trim().match(/^start\s+(feature|bug|bugfix|chat)\s*:\s*([\s\S]+)$/i)
      if (match === null) return null
      const type = (match[1] ?? "").toLowerCase()
      return { type: type.startsWith("bug") ? "bugfix" : type, problem: (match[2] ?? "").trim() }
    }
    const texts = ["start ", "START\n"].flatMap((start) =>
      ["feature", "Bug", "bugfix", "chat", "review", ""].flatMap((kind) =>
        [...everyText([":", " ", "\n", "x"], 5)].map((rest) => start + kind + rest),
      ),
    )
    same(texts, parseStart, old)
    expect(parseStart(`start bug${" ".repeat(LONG)}x`)).toBeNull()
    expect(meantVerb("start bugfix:  the list  ", { stage: "none" })).toBe(
      'qualitylayer task start "the list" --type bug',
    )
    expect(meantVerb("start chat: x", { stage: "none" })).toEndWith(" --type chat")
    expect(meantVerb("start feature: x", { stage: "none" })).toBe('qualitylayer task start "x"')
  })

  test("the tasks a note names", () => {
    same(
      [...everyText(["T1", ",", " "], 7)].map((text) => text.trim()),
      (task) => noteTasks({ task }),
      (task) => task.split(/\s*,\s*/).filter((id) => id !== ""),
    )
    expect(noteTasks({ task: `T1${" ".repeat(LONG)}T2` })).toHaveLength(1)
  })

  test("a long headline ends at a word", () => {
    const text = `${"word ".repeat(23)}, ; :${" next".repeat(20)}`
    expect(headline(text)).toBe(`${"Word"}${" word".repeat(22)}…`)
  })

  test("a reviewer's findings, one per heading", () => {
    const old = (reply: string) => reply.split(/^##\s+F(\d+)\s+(.+)$/m)
    const now = (reply: string) => reply.split(/^##\s+F(\d+)\s+(\S.*|)$/m)
    const texts = [...everyText(["## F1", " ", "\n", "a.ts:1", "x"], 6)]
    // A heading that ends the reply without naming a place starts no finding and joins none.
    const placed = texts.filter((text) => !/## F1\s+$/.test(text))
    same(placed, now, old)
    expect(findingsIn("## F1 a.ts:1\nWrong.\n\n## F2 a.ts:2\nAlso.\n\n## F3 \n", ["a.ts"])).toEqual(
      [
        expect.objectContaining({ n: 1, what: "Wrong." }),
        expect.objectContaining({ n: 2, what: "Also." }),
      ],
    )
    expect(findingsIn(`## F1${" ".repeat(LONG)}\n`, ["a.ts"])).toEqual([])
  })
})

describe("the paths and files in a search", () => {
  const files =
    /\b[\w.@-]+\.(?:tsx?|jsx?|go|rs|py|md|jsonc?|toml|ya?ml|css|html|sh|sql|txt|svg|png|webp)\b/g
  const before = (query: string) => {
    const text = query.replaceAll("\\", "/")
    const path = /(?:[\w.@-]+\/)+[\w.@-]+/g
    const found = [...(text.match(path) ?? []), ...(text.replace(path, " ").match(files) ?? [])]
    return [...new Set(found)].slice(0, 8)
  }

  test("are the ones found before", () => {
    same(everyText(["a", "/", ".ts", " ", "-", ".b"], 6), queryPaths, before)
    same(everyText(["a", "@", ".ts", "x", ".", "é"], 6), queryPaths, before)
    const path = /(?:[\w.-]+\/)+[\w.-]+/g
    const now = /(?<![\w.-])[\w.-]+(?:\/[\w.-]+)+/g
    same(
      everyText(["a", "/", ".", " ", "@"], 7),
      (text) => [text.match(now), text.replace(now, " ")],
      (text) => [text.match(path), text.replace(path, " ")],
    )
  })

  test("a long text without one is read once", () => {
    expect(queryPaths("a-".repeat(LONG))).toEqual([])
    expect(searchWords("a".repeat(LONG))).toEqual(["a".repeat(LONG)])
    expect(queryPaths(`${"a.".repeat(LONG)} src/one.ts`)).toEqual(["src/one.ts"])
  })
})

describe("files", () => {
  test("the declarations of a style attribute", () => {
    same(everyText(["a:b", ";", '"', "'", "(", ")", " "], 6), declarationsOf, (style) =>
      (style.match(/(?:"[^"]*"|'[^']*'|\([^)]*\)|[^;"'(]|["'(])+/g) ?? [])
        .map((rule) => rule.trim())
        .filter(Boolean),
    )
    expect(declarationsOf(`${"(".repeat(LONG)};a:b`)).toEqual(["(".repeat(LONG), "a:b"])
  })

  test("a settings file ends with one line break", () => {
    expect(tomlSet(`a = 1${"\n".repeat(LONG)}`, null, "a", "2").text).toBe("a = 2\n")
    expect(tomlSet("a = 1\n\n\n\n[t]\nb = 1\n\n", "t", "b", "2").text).toBe("a = 1\n\n[t]\nb = 2\n")
  })

  test("the export that ends the diagram library", () => {
    const old = /export\s*\{\s*([\w$]+)\s+as\s+default\s*\}\s*;?\s*$/
    for (const end of everyText([";", " ", "\n", "x"], 5)) {
      const script = `let a=1;export{a as default}${end}`
      expect({ end, found: classicMermaid(script) !== null }).toEqual({
        end,
        found: old.test(script),
      })
    }
  })
})
