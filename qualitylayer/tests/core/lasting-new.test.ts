// New artifact in the Artifacts place: a lasting artifact from one blank page, with the same name, title
// and refusals as Keep.

import { afterAll, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { readLasting } from "../../src/core/artifact/lasting.ts"
import { newLastingArtifact } from "../../src/core/artifact/lasting-new.ts"
import { type World, world } from "../helpers/lastingWorld.ts"

const worlds: World[] = []
afterAll(async () => {
  for (const w of worlds) await w.cleanup()
})

test("a blank lasting artifact with one index.html that reads back", async () => {
  const w = await world()
  worlds.push(w)
  const repo = await w.repo("site")
  const made = await newLastingArtifact(repo.ctx, repo.dir, {
    name: "checkout-flow",
    title: "Checkout <flow>",
    purpose: "The three checkout steps.",
  })
  expect(made.ok && made.data).toEqual({
    name: "checkout-flow",
    where: "repository",
    path: ".qualitylayer/artifacts/checkout-flow",
    files: 2,
  })
  const read = await readLasting(repo.dir, "checkout-flow")
  expect(read.ok && read.data.pages).toEqual(["index.html"])
  expect(read.ok && read.data.config.title).toBe("Checkout <flow>")
  const html = await readFile(
    join(repo.dir, ".qualitylayer/artifacts/checkout-flow/index.html"),
    "utf8",
  )
  expect(html).toContain("<title>Checkout &lt;flow&gt;</title>")
  expect(html).toContain('content="The three checkout steps."')
  expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1"')
  expect(html).not.toContain("width=1280")
  // Its name and how to begin: Edit has text to change from the start.
  expect(html).toContain("<h1>Checkout &lt;flow&gt;</h1>\n<p>Empty so far. Tell the agent")
})

test("an existing name, a bad name and a missing title are refused", async () => {
  const w = await world()
  worlds.push(w)
  const repo = await w.repo("site")
  const input = { name: "flow", title: "Flow", purpose: "" }
  expect((await newLastingArtifact(repo.ctx, repo.dir, input)).ok).toBe(true)
  const again = await newLastingArtifact(repo.ctx, repo.dir, input)
  expect(!again.ok && again.error.message).toContain("already exists")
  const name = await newLastingArtifact(repo.ctx, repo.dir, { ...input, name: "Not A Name" })
  expect(!name.ok && name.error.message).toContain("not an artifact name")
  const title = await newLastingArtifact(repo.ctx, repo.dir, { ...input, name: "ok", title: "  " })
  expect(!title.ok && title.error.message).toContain("title")
})
