import { afterEach, expect, test } from "bun:test"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { fillVerify, runAgent } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let server: Cockpit
afterEach(async () => {
  await server?.kill()
  repo?.cleanup()
})
test("a personal confirmation reaches the real CLI immediately and survives a later Review change", async () => {
  repo = await tmpRepo()
  const trace = await runAgent(repo, "add a --version flag", {
    build: true,
    onlyYou: true,
    stopAt: "final",
  })
  await fillVerify(trace.final.json)
  expect((await repo.run(["gate", "open", "final"])).json.ok).toBe(true)
  server = await startCockpit(repo)
  const rows = (await server.json("/api/tasks")).tasks as { id: string }[]
  const id = rows[0]?.id ?? ""
  const data = (await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task as {
    gate: { id: string }
    items: { id: string; digest: string; kind: string }[]
  }
  const item = data.items.find((i) => i.kind === "confirm")
  expect(item).toBeDefined()
  const route = `/api/tasks/${encodeURIComponent(id)}/interaction/steps/confirm`
  const post = (seen: string) =>
    server.api(route, {
      method: "POST",
      body: JSON.stringify({
        item: item?.id,
        seen,
        gateId: data.gate.id,
        kind: "confirm",
        note: "I ran it in my company and the answer reached the asker",
      }),
    })
  expect((await post("stale wording")).status).toBe(409)
  const blankRecord = await server.api(route, {
    method: "POST",
    body: JSON.stringify({
      item: item?.id,
      seen: item?.digest,
      gateId: data.gate.id,
      kind: "record",
      note: "  ",
    }),
  })
  expect(blankRecord.status).toBe(409)
  const recordNote = "Please record that I tested the version flag in my own terminal"
  const requested = await server.api(route, {
    method: "POST",
    body: JSON.stringify({
      item: item?.id,
      seen: item?.digest,
      gateId: data.gate.id,
      kind: "record",
      note: recordNote,
    }),
  })
  expect(requested.status).toBe(200)
  expect(JSON.stringify((await repo.run(["question", "poll"])).json)).toContain(recordNote)
  const confirmed = await post(item?.digest ?? "")
  expect(confirmed.status).toBe(200)
  const taken = await repo.run(["question", "poll"])
  expect(taken.json.ok).toBe(true)
  expect(JSON.stringify(taken.json)).toContain("I ran it in my company")
  const refresh = (await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task as {
    items: { id: string; state: string }[]
  }
  expect(refresh.items.find((i) => i.id === item?.id)?.state).toBe("settled")
  await server.api(`/api/tasks/${encodeURIComponent(id)}/gate`, {
    method: "POST",
    body: JSON.stringify({
      decision: "changes",
      gateId: data.gate.id,
      remark: "Name the flag in the setup guide",
    }),
  })
  const after = (await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task as {
    items: { id: string; state: string }[]
  }
  expect(after.items.find((i) => i.id === item?.id)?.state).toBe("settled")
})
