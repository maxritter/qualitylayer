// What the person confirmed with their own hands is kept for exactly the points a reviewer left to them.

import { expect, test } from "bun:test"
import { join } from "node:path"
import { readAttestations, recordAttestation } from "../../src/core/attestations.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

const said = (item: string, text: string) => ({ item, text, by: "agent" as const })

test("only a point a reviewer left to the person is attested, the latest words standing", async () => {
  const f = await verifyFixture()
  const task = await f.inReview(
    "1 person: one live call only you can make\n2 pass: seen\nbugs: none",
  )
  for (const item of ["done 2", "banana", "review", "acceptance A1"])
    expect((await recordAttestation(f.ctx, task, said(item, "fine"))).ok, item).toBe(false)
  expect((await recordAttestation(f.ctx, task, said("done 1", " "))).ok).toBe(false)
  expect(await readAttestations(f.ctx, task)).toEqual([])

  expect((await recordAttestation(f.ctx, task, said("done 1", "it gave 7 days"))).ok).toBe(true)
  expect((await recordAttestation(f.ctx, task, said("done:1", "confirmed again"))).ok).toBe(true)
  expect(await readAttestations(f.ctx, task)).toMatchObject([
    { item: "done:1", text: "confirmed again", by: "agent" },
  ])
  const file = join(task.runtimeDir, "attestations.json")
  expect(await f.ctx.fs.readFile(file)).toContain("confirmed again")
})
