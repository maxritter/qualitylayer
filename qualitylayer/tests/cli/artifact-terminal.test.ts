import { afterEach, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome } from "../../src/server/render.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
const chrome = findChrome((key) => process.env[key])
beforeAll(ensureBuilt)
afterEach(() => repo?.cleanup())

async function artifact() {
  repo = await tmpRepo()
  await repo.run(["settings", "set", "answers", "terminal"])
  const made = await repo.run(["artifact", "new", "settings", "--folder", "--project"])
  expect(made.code).toBe(0)
  const folder = join(repo.repo, "docs/artifacts/settings")
  await Bun.write(join(folder, "index.html"), "<!doctype html><title>Home</title><h1>Overview</h1>")
  await Bun.write(
    join(folder, "billing.html"),
    '<!doctype html><title>Billing</title><section id="billing"><h1>Billing settings</h1><label for="name">Account name</label><input id="name" placeholder="Your name"><button id="save">Save account</button><div id="duplicate"></div><div id="duplicate"></div><div hidden id="hidden"></div></section>',
  )
  return folder
}

test("Terminal artifact show sketches the requested page, names missing Chrome and never opens", async () => {
  await artifact()
  await repo.run(["settings", "set", "answers", "app"])
  const reply = await repo.run(
    ["artifact", "show", "settings", "--page", "billing", "--open", "--terminal"],
    {
      env: { QUALITYLAYER_CHROME: "none" },
    },
  )
  expect(reply.code).toBe(0)
  expect(reply.json.page).toBe("billing.html")
  expect(reply.json.printed).toContain("Billing settings")
  expect(reply.json.printed).toContain("[ Your name ] [name]")
  expect(reply.json.printed).toContain("( Save account ) [save]")
  expect(reply.json.message).toContain("Chrome or Chromium")
  expect(reply.json.opened).toBeUndefined()
  const missing = await repo.run(["artifact", "show", "settings", "--page", "missing"])
  expect(missing.code).not.toBe(0)
  expect(missing.json.error).toMatchObject({ code: "bad_args" })
})

test.skipIf(!chrome)(
  "Terminal artifact show captures the rendered controls of a script-backed page",
  async () => {
    if (!chrome) throw new Error("Chrome is unavailable")
    const folder = await artifact()
    await Bun.write(
      join(folder, "billing.html"),
      '<!doctype html><title>Billing</title><div id="root"></div><script>document.getElementById("root").innerHTML=\'<section id="billing"><h1>Rendered billing</h1><button id="pay">Pay invoice</button><button hidden id="secret">Hidden control</button></section>\'</script>',
    )
    const reply = await repo.run(["artifact", "show", "settings", "--page", "billing"], {
      env: { QUALITYLAYER_CHROME: chrome },
    })
    expect(reply.code).toBe(0)
    expect(reply.json.printed).toContain("Rendered billing")
    expect(reply.json.printed).toContain("( Pay invoice ) [pay]")
    expect(reply.json.printed).not.toContain("Hidden control")
    expect(typeof reply.json.picture).toBe("string")
    const png = await Bun.file(String(reply.json.picture)).bytes()
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    const read = await repo.run(["read", "artifact", "settings", "--page", "billing"], {
      env: { QUALITYLAYER_CHROME: chrome },
    })
    expect(read.code).toBe(0)
    expect(read.json.printed).toContain("( Pay invoice ) [pay]")
  },
)

test("a project artifact takes no typed comment: standalone feedback is retired", async () => {
  await artifact()
  const refused = await repo.run(
    [
      "artifact",
      "comments",
      "add",
      "settings",
      "--page",
      "billing",
      "--section",
      "save",
      "--asked",
      "Rename it",
    ],
    { env: { QUALITYLAYER_AGENT: "claude-code", QUALITYLAYER_CHROME: "none" } },
  )
  expect(refused.code).not.toBe(0)
  expect(JSON.stringify(refused.json)).toContain("retired")
})
