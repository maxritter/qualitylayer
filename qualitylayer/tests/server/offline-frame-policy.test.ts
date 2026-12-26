import { expect, test } from "bun:test"
import { realCtx } from "../../src/ctx.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("the actual App shell allows inline and offline document frames without allowing framed App routes", async () => {
  const fixture = await tmpRepo()
  const ctx = realCtx({ env: fixture.env, cwd: fixture.repo })
  const hub = new Hub()
  const handle = createHandler(admitted(ctx), { port: 31911, token: "offline-policy-fixture" }, hub)
  try {
    const response = await handle(
      new Request("http://127.0.0.1:31911/", { headers: { host: "127.0.0.1:31911" } }),
    )
    expect(response.status).toBe(200)
    const policy = response.headers.get("content-security-policy") ?? ""
    const frame = policy.split("; ").find((directive) => directive.startsWith("frame-src "))
    // Its own documents, and the sixty ports a machine's page is served on: no other local port,
    // so neither an App route nor another program on this computer can be framed.
    const sources = (frame ?? "").split(" ").slice(1)
    expect(sources.slice(0, 2)).toEqual(["blob:", "data:"])
    expect(sources.slice(2)).toEqual(
      Array.from({ length: 60 }, (_, n) => `http://127.0.0.1:${41940 + n}`),
    )
    expect(sources).not.toContain("http://127.0.0.1:31911")
    expect(policy).not.toContain("*")
    // Every other directive, in full.
    expect(policy.split("; ").filter((directive) => !directive.startsWith("frame-src "))).toEqual([
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      // The signed-in App is never shown inside another page.
      "frame-ancestors 'none'",
    ])
    expect(await response.text()).toContain('<div id="root">')
  } finally {
    hub.close()
    fixture.cleanup()
  }
})
