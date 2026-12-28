// Share and Open shared in the demo: the App's own client gets answers of the server's shape, and
// nothing goes to the network.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { openSharedApi, shareApi, shareReason } from "../../src/ui/api-share.ts"
import { demoAnswers } from "../../src/ui/demo/fetch.ts"
import { DEMO_LINK_OPENS_WITH } from "../../src/ui/demo/share.ts"

const network = globalThis.fetch
beforeEach(() => {
  const answer = demoAnswers("", undefined, { base: "http://demo.test/app-demo" })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const reply = await answer(input, init)
    if (reply === null) throw new Error(`The demo let ${String(input)} out`)
    return reply
  }) as typeof fetch
})
afterEach(() => {
  globalThis.fetch = network
})

const PLACE = { where: { scope: "project" as const, id: "web" }, file: "docs/artifacts/tide.html" }
const refusalOf = (asked: Promise<unknown>) => asked.then(() => "opened", shareReason)

test("a link made in the demo is there when the card opens again", async () => {
  expect(await shareApi.state(PLACE)).toMatchObject({ link: null, round: 1 })
  const { link } = await shareApi.link(PLACE, { password: "slack-water", comments: true })
  expect(link).toMatchObject({ password: "slack-water" })
  expect((await shareApi.state(PLACE)).link).toEqual(link)
  expect((await shareApi.file(PLACE, { comments: true })).name).toBe("tide.html")
  expect(await shareApi.state({ task: "platform~demo", step: "plan" })).toMatchObject({
    link: null,
  })
})

test("a link of someone else is looked at, its password asked for, and opened", async () => {
  expect(await refusalOf(openSharedApi.lookAtLink("https://evil.test"))).toBe("not_a_link")
  expect(await refusalOf(openSharedApi.lookAtLink("https://it-ended.shipstatic.com"))).toBe("ended")
  expect(await openSharedApi.lookAtLink("https://once-again.shipstatic.com")).toMatchObject({
    ...{ kind: "artifact", round: 2 },
  })
  expect(await openSharedApi.lookAtLink("https://returned-plan.shipstatic.com")).toMatchObject({
    known: [{ kind: "task", task: "platform~demo", page: "plan", replace: true }],
  })
  expect(await openSharedApi.lookAtLink("https://design-back.shipstatic.com")).toMatchObject({
    ...{ design: true, known: [{ kind: "artifact", task: "platform~demo" }] },
  })
  const locked = "https://locked-page.shipstatic.com/"
  expect(await refusalOf(openSharedApi.lookAtLink(locked))).toBe("password")
  expect(await refusalOf(openSharedApi.lookAtLink(locked, "guess-it"))).toBe("wrong_password")
  const seen = await openSharedApi.lookAtLink(locked, DEMO_LINK_OPENS_WITH)
  expect(seen).toMatchObject({ kind: "plan", ways: ["plan", "page"] })
  expect(await openSharedApi.page(seen.ticket)).toContain("Delivery notes")
  const opened = await openSharedApi.open({ ticket: seen.ticket, project: "platform", as: "plan" })
  expect(opened).toMatchObject({ kind: "task", task: "platform~demo" })
  const file = new Blob(["<html></html>"], { type: "text/html" })
  expect((await openSharedApi.lookAtFile(file)).ways).toEqual(["page"])
})
