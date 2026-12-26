// The mark that says a page came from someone else: an element of the page, whatever its words show.

import { expect, test } from "bun:test"
import { isMarkedAsShared, markedAsShared } from "../../src/core/share/received.ts"

const page = (head: string) =>
  `<!doctype html><html><head>${head}<title>Plan</title></head><body><h1>Plan</h1></body></html>`

test.each([
  ["a comment", '<!-- <meta name="ql:shared"> -->'],
  ["a script", "<script>const sample = '<meta name=\"ql:shared\">'</script>"],
  ["another name", '<meta name="ql:shared-styles" content="x">'],
])("%s does not mark a page, and the page can still be marked", (_, head) => {
  expect(isMarkedAsShared(page(head))).toBe(false)
  const marked = markedAsShared(page(head))
  expect(isMarkedAsShared(marked)).toBe(true)
  expect(marked).toStartWith("<!doctype html>")
  expect(marked).toContain("<h1>Plan</h1>")
})

test("a real element marks it, however it is written", () => {
  for (const mark of ['<meta name="ql:shared" content="x">', "<META content=x NAME=QL:Shared>"])
    expect(isMarkedAsShared(page(mark))).toBe(true)
  const once = markedAsShared(page(""))
  expect(markedAsShared(once)).toBe(once)
})
