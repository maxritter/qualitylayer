import { expect, test } from "bun:test"
import { checkArtifactSource } from "../../src/core/artifact/check.ts"

test("artifact check distinguishes native source validation from rendered quality", () => {
  const good =
    '<!doctype html><html lang="en"><head><title>Welcome</title><meta name="description" content="First use"></head><body><h1>Welcome</h1></body></html>'
  expect(checkArtifactSource(good)).toMatchObject({ valid: true, verification: "source only" })
  const bad = checkArtifactSource(
    '<html><body><x-dc></x-dc><script src="./support.js"></script><div id="one"></div><div id="one"></div></body></html>',
  )
  expect(bad.valid).toBe(false)
  expect(bad.findings.map((f) => f.rule)).toEqual(
    expect.arrayContaining([
      "complete-page",
      "language",
      "title",
      "purpose",
      "native-html",
      "unique-id",
    ]),
  )
  expect(bad.then_do).toContain("390")
})
