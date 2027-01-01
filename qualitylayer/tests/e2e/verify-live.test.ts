// A review through the real binary: what the reviewer hands in is what the App shows of each point, and
// what it wants changed comes back once, for the agent to fix and to show.

import { afterEach, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { approveInCockpit, type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { BUILT } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type RunResult, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder } from "../helpers/walkedRepo.ts"

let repo: TmpRepo
let cockpit: Cockpit | null = null

beforeAll(ensureBuilt)

afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  repo?.cleanup()
})

const walk = ladder({ rungs: ["verify"] })

type Detail = {
  stage: string
  verifyMode?: string | null
  stops?: Record<string, { proof: { point: number; state: string }[] }>
}

async function detail(server: Cockpit): Promise<Detail> {
  const listed = (await server.json("/api/tasks")).tasks as { id: string }[]
  const id = encodeURIComponent(listed[0]?.id ?? "")
  return (await server.json(`/api/tasks/${id}`)).task as Detail
}

const states = async (server: Cockpit) =>
  (await detail(server)).stops?.verify?.proof.map(({ point, state }) => [point, state])

/** The reviewer the reply hands out: it answers in plain text, as its brief says. */
async function answer({ json }: RunResult, text: string): Promise<RunResult> {
  const [started] = json.start as { brief_file: string }[]
  const brief = await Bun.file(started?.brief_file ?? "").text()
  const id = / verdict (\S+) --task /.exec(brief)?.[1] ?? ""
  const file = join(repo.root, "answer.txt")
  await Bun.write(file, text)
  return repo.run(["verdict", id, "--file", file])
}

test("the App shows what the reviewer said, and a fix opens the review once the agent shows it", async () => {
  const walked = await walk.at("verify")
  repo = walked.repo
  cockpit = await startCockpit(repo)
  expect((await detail(cockpit)).stage).toBe("verify")

  const said = "1 pass: it printed 1.0.0\n2 fail: an unknown flag exits 0\n"
  const bug = `bug ${BUILT}:1 the version is typed in, so it goes stale\n`
  expect((await answer(walked.trace.final, said + bug)).json.recorded).toBe(true)
  // An unknown review is refused: nobody writes into somebody else's.
  expect((await repo.run(["verdict", crypto.randomUUID(), "--file", "x"])).json.ok).toBe(false)
  const found = await repo.run(["done"])
  expect(found.json).toMatchObject({ kind: "missing" })
  expect(JSON.stringify(found.json.missing)).toContain("so it goes stale")
  expect((await detail(cockpit)).verifyMode).not.toBe("yours")
  expect(await states(cockpit)).toEqual([
    [1, "proven"],
    [2, "failed"],
  ])

  await Bun.write(join(repo.repo, BUILT), "export { version } from '../package.json'\n")
  const again = await repo.run(["done"])
  expect(again.json).toMatchObject({ kind: "missing", missing: [{ id: "point:2" }] })
  const proof = ["--prove", "2: bun test tests/version.test.ts"]
  expect((await repo.run(["done", ...proof])).json.kind).toBe("ready")
  expect(await states(cockpit)).toEqual([
    [1, "proven"],
    [2, "proven"],
  ])
  expect((await approveInCockpit(repo)).status).toBe(200)
  expect((await detail(cockpit)).stage).toBe("shipped")
}, 180_000)
