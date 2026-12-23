// The demonstration's licence: a bought one by default, so public screens show nothing extra, and every
// other state on request.

import { expect, test } from "bun:test"
import { createDemoApi } from "../../src/ui/demo/api.ts"
import { demoLicence } from "../../src/ui/demo/licence.ts"
import { needOfLicence } from "../../src/ui/licence-words.ts"
import { tourExampleApi } from "../../src/ui/tour/example.ts"

test("the default demo is a licensed person: work runs, and no trial is counted", async () => {
  const licence = await tourExampleApi(createDemoApi(() => {}, "plan", {}, "plan-q").api).licence()
  expect(licence).toMatchObject({ state: "active", tier: "solo", updates: { covered: true } })
  expect(needOfLicence(licence)).toBeNull()
})

test("?licence= opens each state, and a newer version alone means the updates ended", async () => {
  const reason = async (search: string) =>
    needOfLicence(await demoLicence(search, () => {}).licence())?.reason ?? null
  expect(await reason("?licence=trial-ending")).toBeNull()
  expect(await reason("?licence=trial-ended")).toBe("trial_ended")
  expect(await reason("?licence=not-covered")).toBe("updates_ended")
  expect(await reason("?licence=inactive")).toBe("inactive")
  expect(await reason("?licence=offline")).toBe("offline")
  expect(await reason("?licence=toString")).toBeNull()
  const held = await demoLicence("?update=withheld", () => {}).licence()
  expect(held.updates?.until).toBeLessThan(Date.now())
})

test("a refused key changes nothing; checking again finds the licence the second time", async () => {
  const api = demoLicence("?licence=offline", () => {})
  await expect(api.activateLicence("bad")).rejects.toThrow("not accepted")
  await expect(api.activateLicence("full")).rejects.toThrow("All 5 computers")
  await api.refreshLicence()
  expect((await api.licence()).state).toBe("validation_required")
  await api.refreshLicence()
  expect((await api.licence()).state).toBe("active")
})
