// The program as people have it: somebody else's page is read in a worker that ships inside it.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { readdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { withBlock } from "../../src/core/share/block.ts"
import { textFile, writeBundle } from "../../src/core/share/bundle.ts"
import { made, page } from "../helpers/shareWorld.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let r: TmpRepo
beforeAll(async () => {
  await ensureBuilt()
  r = await tmpRepo()
}, 180_000)
afterAll(() => r.cleanup())

/** Opens a file with this page in it, as it was sent. */
async function open(name: string, words: string) {
  const html = page(`${words}<script src="cards.jsx"></script><script src="a.test.js"></script>`)
  const files = [textFile("index.html", html)]
  files.push(textFile("cards.jsx", "const Card = () => <b>Drawn</b>"), textFile("a.test.js", "1"))
  const file = join(r.root, `${name}.html`)
  await writeFile(file, withBlock(html, writeBundle(made({ shape: "folder", files })) ?? ""))
  return r.run(["open-shared", file])
}

test("the built program opens a shared folder, and stops at one nobody can read", async () => {
  const good = await open("good", "Cards")
  expect(good.code, good.stderr).toBe(0)
  const [name = ""] = await readdir(join(r.repo, "docs/artifacts"))
  expect((await readdir(join(r.repo, "docs/artifacts", name))).sort()).toEqual([
    ...["a.part.js", "artifact.json", "cards.jsx", "index.html"],
  ])

  // Packed in the worker too, with the program's own React.
  const out = join(r.root, "out.html")
  const made = await r.run([
    "artifact",
    "export",
    name,
    "--project",
    "--format",
    "html",
    "--out",
    out,
  ])
  expect(made.code, made.stderr).toBe(0)
  expect(await readFile(out, "utf8")).toContain('React.createElement("b", null, "Drawn")')

  const tangled = Array.from({ length: 14_000 }, (_, at) => `<b a${at}><p>`).join("")
  const bad = await open("bad", tangled)
  expect(bad.code).not.toBe(0)
  expect(`${bad.stdout}${bad.stderr}`).toContain("QualityLayer stopped")
  expect(await readdir(join(r.repo, "docs/artifacts"))).toEqual([name])
}, 60_000)
