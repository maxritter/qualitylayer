// Cancel in Edit: the page and its Undo are again what they were when Edit was opened, whatever the person
// changed, undid, did again or left as it was in between, and nothing from before is touched. On an
// artifact of the Library, the Plan's page and Verify's.

import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Ctx } from "../../src/ctx.ts"
import { editPage, type PageEditReply, pageEditState } from "../../src/server/page-edit.ts"
import { cleanWorlds, draw, planned, unwrap, type World, world } from "../helpers/stopWorld.ts"

afterEach(cleanWorlds)

const PAGE = `<!doctype html><html><head><title>Bill</title></head><body><main>
<h1>Bill what they use</h1>
<p>Pay per seat</p>
<p>Every request is counted</p>
</main></body></html>`

type Op = Record<string, unknown>
type Where = { scope: "task" | "project"; id: string; file: string }

const PAGES: Record<string, (w: World) => Promise<{ where: Where; path: string }>> = {
  "a Library artifact": async (w) => {
    const file = ".qualitylayer/artifacts/checkout/index.html"
    const path = join(w.cwd, file)
    await mkdir(dirname(path), { recursive: true })
    const facts = { v: 1, title: "Checkout", purpose: "Look", entry: "index.html" }
    await writeFile(join(dirname(path), "artifact.json"), JSON.stringify(facts))
    await writeFile(path, PAGE)
    return { where: { scope: "project", id: w.repo.id, file }, path }
  },
  "the Plan's page": async (w) => {
    const { task, id } = await planned(w)
    const path = await draw(task, "plan", PAGE)
    return { where: { scope: "task", id, file: "artifacts/page-plan.html" }, path }
  },
  "Verify's page": async (w) => {
    const { task, id } = await planned(w)
    const path = await draw(task, "verify", PAGE)
    return { where: { scope: "task", id, file: "artifacts/page-verify.html" }, path }
  },
}

async function opened(kind: string) {
  const w = await world()
  const made = PAGES[kind]
  if (made === undefined) throw new Error(`No page ${kind}`)
  const { where, path } = await made(w)
  const read = async (session?: string) => unwrap(await pageEditState(w.ctx, where, session))
  const send = (op: Op, session?: string) =>
    editPage(w.ctx, where, { ...op, ...(session ? { session } : {}) })
  const edit = async (op: Op, session: string) => unwrap(await send(op, session))
  const at = async (nth: number) => {
    const unit = (await read()).units[nth]
    if (!unit) throw new Error("No such text")
    return { unit: unit.id, was: unit.text }
  }
  return {
    ctx: w.ctx as Ctx,
    read,
    send,
    edit,
    path,
    disk: () => readFile(path, "utf8"),
    text: async (nth: number, words: string, session: string) =>
      edit({ kind: "text", ...(await at(nth)), runs: [words] }, session),
    centre: async (nth: number, session: string, value = "center") =>
      edit({ kind: "style", ...(await at(nth)), property: "text-align", value }, session),
    sendText: async (nth: number, words: string, session: string) =>
      send({ kind: "text", ...(await at(nth)), runs: [words] }, session),
    sendCentre: async (nth: number, session: string, value: string) =>
      send({ kind: "style", ...(await at(nth)), property: "text-align", value }, session),
    /** The history's own limits cut it; `all` also takes what Cancel keeps. */
    prune: async (what: "history" | "all" = "history") => {
      for await (const name of new Bun.Glob("**/revisions/*").scan({ cwd: w.root, dot: true }))
        if (what === "all" || !name.includes("/opened-")) await rm(join(w.root, name))
    },
    /** Cancel, with `meanwhile` done after it checked the page and before it writes. */
    whileWriting: async (meanwhile: () => Promise<unknown>, session: string) => {
      const { fs } = w.ctx
      let checked = false
      const readdir: typeof fs.readdir = async (path) => {
        // The last thing it reads before it writes: which versions the history has.
        if (!checked && path.endsWith("revisions")) {
          checked = true
          await meanwhile()
        }
        return fs.readdir(path)
      }
      return editPage({ ...w.ctx, fs: { ...fs, readdir } }, where, { kind: "back", session })
    },
    done: async (session: string) =>
      edit({ kind: "told", revision: (await read()).revision }, session),
  }
}

/** What the person has of a page: its texts and looks, and what Undo and Redo and its agent still know. */
const seen = ({ revision, units, canUndo, canRedo, changes }: PageEditReply) => ({
  ...{ revision, units, canUndo, canRedo, changes },
})

/** Small, and the same on every run. */
function dice(seed: number) {
  let now = seed
  return (sides: number) => {
    now = (now * 48_271) % 2_147_483_647
    return now % sides
  }
}

type Opened = Awaited<ReturnType<typeof opened>>
type Window = { start: string; last: string; own: boolean; state: object | null }

/** One change by one window, as the dice say. False where there was nothing to do. */
async function change(page: Opened, roll: (sides: number) => number, session: string) {
  const now = await page.read()
  const pick = roll(6)
  if (pick === 0 && now.canUndo) return page.send({ kind: "undo" }, session)
  if (pick === 1 && now.canRedo) return page.send({ kind: "redo" }, session)
  if (pick === 2) return page.sendCentre(roll(3), session, ["left", "center"][roll(2)] ?? "left")
  return page.sendText(roll(3), `Words ${roll(5)}`, session)
}

/** Two windows, an agent and a cut history; at the end each window cancels, and is checked on its own. */
async function sequence(
  page: Opened,
  roll: (sides: number) => number,
  round: string,
  met: { back: number; changed: number },
) {
  const windows = new Map<string, Window>()
  let cut = false
  const busy = roll(2) === 0
  for (let n = 0; n < 4 + roll(8); n++) {
    const who = busy && roll(4) === 0 ? "b" : "a"
    if (busy && roll(9) === 0)
      await writeFile(page.path, (await page.disk()).replace(/<\/main>/, `<i>${n}</i></main>`))
    if (roll(9) === 0) {
      await page.prune()
      cut = true
    }
    const [before, state] = [await page.disk(), seen(await page.read())]
    const done = await change(page, roll, `${round}${who}`)
    if (!done.ok || !done.data.wrote) continue
    const at = windows.get(who) ?? { start: before, last: before, own: true, state }
    windows.set(who, { ...at, own: at.own && at.last === before, last: await page.disk() })
  }
  for (const [who, { start, last, own, state }] of [...windows].reverse()) {
    const [label, before] = [`${round}${who}`, await page.disk()]
    const back = await page.send({ kind: "back" }, label)
    expect(back.ok, label).toBe(own && last === before)
    expect(await page.disk(), label).toBe(back.ok ? start : before)
    if (back.ok && !cut) expect(seen(await page.read()), label).toEqual(state as never)
    if (back.ok) met.back++
    else met.changed++
  }
}

for (const kind of Object.keys(PAGES))
  describe(kind, () => {
    test("a change undone and another one made: Cancel brings the saved change back, and its Undo", async () => {
      const page = await opened(kind)
      await page.text(1, "Pay per request", "first")
      await page.done("first")
      const before = { state: seen(await page.read()), html: await page.disk() }
      await page.edit({ kind: "undo" }, "second")
      await page.text(1, "Pay per call", "second")
      const back = await page.edit({ kind: "back" }, "second")
      expect(back.html).toContain("Pay per request")
      expect(await page.disk()).toBe(before.html)
      expect(seen(await page.read())).toEqual(before.state)
      await page.edit({ kind: "undo" }, "third")
      expect(await page.disk()).toBe(PAGE)
    })

    test("a look chosen again changes nothing, so Cancel leaves the one that was saved", async () => {
      const page = await opened(kind)
      await page.centre(1, "first")
      await page.done("first")
      const html = await page.disk()
      expect(html).toContain("center")
      expect((await page.centre(1, "second")).wrote).toBe(false)
      const refused = await page.send({ kind: "back" }, "second")
      expect(refused.ok).toBe(false)
      expect(await page.disk()).toBe(html)
    })

    test("what its agent wrote meanwhile stays: Cancel says so and writes nothing", async () => {
      for (const later of [false, true]) {
        const page = await opened(kind)
        await page.text(1, "Pay per request", "mine")
        await writeFile(page.path, (await page.disk()).replace("counted", "counted once"))
        if (later) await page.text(0, "Bill use", "mine")
        const html = await page.disk()
        const refused = await page.send({ kind: "back" }, "mine")
        expect(refused).toMatchObject({ ok: false })
        expect(refused.ok ? "" : refused.error.message).toContain("The page changed meanwhile")
        expect(await page.disk()).toBe(html)
      }
    })

    test("what its agent wrote before the first change of this time stays under it", async () => {
      const page = await opened(kind)
      await writeFile(page.path, PAGE.replace("counted", "counted once"))
      const html = await page.disk()
      await page.text(1, "Pay per request", "mine")
      await page.edit({ kind: "back" }, "mine")
      expect(await page.disk()).toBe(html)
    })

    test("another window's edit in between: nobody's half is taken back in silence", async () => {
      const page = await opened(kind)
      await page.text(1, "Pay per request", "a")
      await page.text(0, "Bill use", "b")
      await page.text(1, "Pay per call", "a")
      const html = await page.disk()
      for (const session of ["a", "b"]) {
        const refused = await page.send({ kind: "back" }, session)
        expect(refused.ok ? "" : refused.error.message).toContain("The page changed meanwhile")
        expect(await page.disk()).toBe(html)
      }
    })

    test("a window that cancels hands the page back to the other one, which can cancel too", async () => {
      const page = await opened(kind)
      await page.text(1, "Pay per request", "a")
      const mine = await page.disk()
      await page.text(0, "Bill use", "b")
      await page.edit({ kind: "back" }, "b")
      expect(await page.disk()).toBe(mine)
      await page.edit({ kind: "back" }, "a")
      expect(await page.disk()).toBe(PAGE)
    })

    test("done in one window, cancelled in another: only the second one's edit goes", async () => {
      const page = await opened(kind)
      await page.text(1, "Pay per request", "a")
      expect(await page.read("b")).toMatchObject({ before: 1, changes: [{}] })
      await page.done("a")
      const finished = await page.disk()
      const mine = await page.text(0, "Bill use", "b")
      expect([mine.changes.length, mine.before]).toEqual([1, 0])
      await page.edit({ kind: "back" }, "b")
      expect(await page.disk()).toBe(finished)
      expect((await page.read("b")).changes).toEqual([])
    })

    test("edits another window never finished stay, and are not in the question", async () => {
      const page = await opened(kind)
      await page.text(1, "Pay per request", "closed")
      const left = await page.disk()
      const mine = await page.text(0, "Bill use", "new")
      expect([mine.changes.length, mine.before]).toEqual([2, 1])
      const back = await page.edit({ kind: "back" }, "new")
      expect([back.changes.length, back.before]).toEqual([1, 1])
      expect(await page.disk()).toBe(left)
    })

    test("told some time later: only what was changed since is still to be told", async () => {
      const page = await opened(kind)
      const { revision } = await page.text(1, "Pay per request", "a")
      await page.text(0, "Bill use", "b")
      await page.edit({ kind: "told", revision }, "a")
      const now = await page.read("b")
      expect([now.changes.length, now.before]).toEqual([1, 0])
      expect(now.changes[0]?.after).toBe("Bill use")
      await page.edit({ kind: "told", revision: "unknown" }, "b")
      expect((await page.read("b")).changes).toHaveLength(1)
    })

    test("told in one window: the other one does not tell it again", async () => {
      const page = await opened(kind)
      await page.text(1, "Pay per request", "a")
      await page.text(0, "Bill use", "b")
      await page.edit({ kind: "back" }, "b")
      await page.text(0, "Bill use", "b")
      await page.done("a")
      const now = await page.read("b")
      expect([now.changes.length, now.before]).toEqual([1, 0])
    })

    test("the same window loaded again goes on with its edits", async () => {
      const page = await opened(kind)
      await page.text(1, "Pay per request", "mine")
      expect(await page.read("mine")).toMatchObject({ before: 0, changes: [{}] })
      await page.edit({ kind: "back" }, "mine")
      expect(await page.disk()).toBe(PAGE)
    })

    test("edits nobody can take back any more are counted as from before", async () => {
      const page = await opened(kind)
      await page.text(1, "Pay per request", "mine")
      await writeFile(page.path, (await page.disk()).replace("counted", "counted once"))
      const again = await page.read("mine")
      expect(again.before).toBe(again.changes.length)
      expect(again.before).toBeGreaterThan(0)
    })

    test("however many versions were made since, Cancel brings the first one back", async () => {
      const page = await opened(kind)
      await page.text(1, "Pay per request", "mine")
      await page.prune()
      await page.edit({ kind: "back" }, "mine")
      expect(await page.disk()).toBe(PAGE)
    })

    test("a long time of editing is still counted, taken back and told", async () => {
      const page = await opened(kind)
      // prune() leaves the history as its limits do after a long time.
      const type = async () => {
        for (let n = 0; n < 3; n++) await page.text(1, `Pay ${n}`, "mine")
        await page.prune()
        return page.read("mine")
      }
      const change = { before: "Pay per seat", after: "Pay 2" }
      expect(await type()).toMatchObject({ before: 0, changes: [change] })
      await page.edit({ kind: "back" }, "mine")
      expect(await page.disk()).toBe(PAGE)
      const typed = await type()
      expect(typed).toMatchObject({ before: 0, changes: [change] })
      await page.done("mine")
      expect((await page.read()).changes).toEqual([])
      expect(await page.disk()).toContain(change.after)
    })

    test("where what stood there is gone, Cancel says so and changes nothing", async () => {
      const page = await opened(kind)
      await page.text(1, "Pay per request", "mine")
      await page.prune("all")
      const html = await page.disk()
      const refused = await page.send({ kind: "back" }, "mine")
      expect(refused.ok ? "" : refused.error.message).toContain("could not be brought back")
      expect(await page.disk()).toBe(html)
    })

    test("what its agent writes while Cancel is on its way is not replaced", async () => {
      const page = await opened(kind)
      await page.text(1, "Pay per request", "mine")
      const theirs = (await page.disk()).replace("counted", "counted once")
      const refused = await page.whileWriting(() => writeFile(page.path, theirs), "mine")
      expect(refused.ok ? "" : refused.error.message).toContain("The page changed meanwhile")
      expect(await page.disk()).toBe(theirs)
    })
  })

// The rules are the same for a stop's page, which is only slower to change.
test("any order of changes in two windows, with an agent and a history that is cut", async () => {
  const page = await opened("a Library artifact")
  const met = { back: 0, changed: 0 }
  const roll = dice(17)
  for (let round = 0; round < 3; round++) await sequence(page, roll, `17-${round}`, met)
  // Both ends were really reached.
  expect(Math.min(met.back, met.changed)).toBeGreaterThan(0)
}, 90_000)
