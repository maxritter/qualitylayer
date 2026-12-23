import { expect, test } from "bun:test"
import { readableOutput, shortPaths } from "../../src/ui/steps/verify/readable-output.ts"

const checkout = "/private/var/folders/h1/x0000gn/T/ql/taskboard"

test("a page in an output reads as its words, a line each", () => {
  const html = `overdue marks: 2
<link rel="stylesheet" href="/styles.css"></head><body><main class="board"><header><h1>Tasks</h1><p class="meta">5 tasks</p></header>
<ul class="list"><li class="task"><span class="check"></span><span class="title">Fish &amp; chips</span><span class="due
overdue">Overdue · 2026-09-28</span></li>
<li class="task done"><span class="check">✓</span><span class="title">Renew the <b>domain</b>s</span></li></ul>`
  expect(readableOutput(html, checkout).split("\n")).toEqual([
    "overdue marks: 2",
    "Tasks",
    "5 tasks",
    "Fish & chips Overdue · 2026-09-28",
    "✓ Renew the domains",
  ])
})

test("an output without a page keeps every character", () => {
  const text = "  a < b && c > d\n\n\n  Array<string>, Map<a, b>, &amp;\n(pass) <li> has a mark\n"
  expect(readableOutput(text, checkout)).toBe(text)
})

test("paths start at the project, a scratch file is its name and home is ~", () => {
  expect(shortPaths(`$ bun test ${checkout}/tests/due.test.ts`, checkout)).toBe(
    "$ bun test tests/due.test.ts",
  )
  expect(shortPaths(`cd ${checkout.replace("/private", "")} && ls`, checkout)).toBe("cd . && ls")
  expect(shortPaths(`${checkout}-old/a.ts`, "/repo")).toBe("a.ts")
  expect(shortPaths("$ sh /private/tmp/claude-501/-private-T/scratchpad/a7.sh", checkout)).toBe(
    "$ sh a7.sh",
  )
  expect(shortPaths("/Users/me/.bun/bin/bun:3", undefined)).toBe("~/.bun/bin/bun:3")
  expect(shortPaths("GET http://localhost:3100/tmp/a.png /home", undefined)).toBe(
    "GET http://localhost:3100/tmp/a.png /home",
  )
})
