import { expect, test } from "bun:test"
import { present } from "../helpers/present.ts"
import { reachThroughForward, startForward, toLocalPort } from "./forward.ts"

test("an assigned loopback port carries pairing and authentication without reserving a fixed Windows port", async () => {
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      if (request.headers.get("host")?.startsWith("evil.example:"))
        return new Response("Refused", { status: 403 })
      if (url.pathname === "/pair/reusable") {
        return new Response(null, {
          status: 302,
          headers: {
            location: "/",
            "set-cookie": "ql_key_f00d=fixture; HttpOnly; SameSite=Strict; Path=/",
          },
        })
      }
      if (request.headers.get("cookie") !== "ql_key_f00d=fixture")
        return new Response("Unauthorized", { status: 401 })
      return Response.json({ tasks: [{ title: "Forwarded fixture" }] })
    },
  })
  const forward = await startForward(0, toLocalPort(present(upstream.port, "upstream.port")))
  try {
    expect(forward.port).toBeGreaterThan(0)
    expect(forward.port).not.toBe(upstream.port)
    const facts = await reachThroughForward({
      forwardedPort: forward.port,
      pairingUrl: `http://localhost:${upstream.port}/pair/reusable`,
      task: "Forwarded fixture",
    })
    expect(facts).toHaveLength(8)
  } finally {
    forward.stop()
    await upstream.stop(true)
  }
})

test("a bind failure rejects its start and never becomes an uncaught listener error", async () => {
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response("fixture"),
  })
  try {
    await expect(
      startForward(
        present(upstream.port, "upstream.port"),
        toLocalPort(present(upstream.port, "upstream.port")),
      ),
    ).rejects.toThrow()
  } finally {
    await upstream.stop(true)
  }
})

test.each([200, 401])(
  "a task-list failure reports status %s without response secrets",
  async (status) => {
    const requests: string[] = []
    const upstream = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname
        requests.push(path)
        if (path === "/pair/reusable")
          return new Response(null, {
            status: 302,
            headers: {
              location: "/",
              "set-cookie": "ql_key_f00d=private-cookie; HttpOnly; SameSite=Strict; Path=/",
            },
          })
        if (request.headers.get("cookie") !== "ql_key_f00d=private-cookie")
          return new Response("Unauthorized", { status: 401 })
        return Response.json(
          {
            tasks: [],
            ...(status === 401
              ? { error: { code: "unauthorized", message: "private-message" } }
              : {}),
            token: "private-token",
            url: "https://private-user:private-password@example.invalid/pair/private-code",
          },
          { status },
        )
      },
    })
    const forward = await startForward(0, toLocalPort(present(upstream.port, "upstream.port")))
    try {
      let failure = ""
      try {
        await reachThroughForward({
          forwardedPort: forward.port,
          pairingUrl: `http://localhost:${upstream.port}/pair/reusable`,
          task: "Missing fixture",
        })
      } catch (cause) {
        failure = String(cause)
      }
      expect(failure).toContain(`"status":${status}`)
      expect(failure).toContain('"taskTitles":[]')
      expect(failure).toContain(`"errorCode":${status === 401 ? '"unauthorized"' : "null"}`)
      expect(failure).not.toContain("private-")
      expect(requests).toEqual(["/api/tasks", "/pair/reusable", "/pair/reusable", "/api/tasks"])
    } finally {
      forward.stop()
      await upstream.stop(true)
    }
  },
)
