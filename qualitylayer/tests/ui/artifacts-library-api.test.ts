// The browser's calls for lasting artifacts: the right route, method and body for each, the answers
// shaped for the UI, and a refusal as an ApiError with the server's words and status.

import { afterEach, expect, mock, test } from "bun:test"
import { ApiError, api } from "../../src/ui/api.ts"

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

function answer(body: unknown, status = 200) {
  const fetched = mock(
    async (_path: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify(body), { status }),
  )
  globalThis.fetch = fetched as unknown as typeof fetch
  return fetched
}

test("standalone history distinguishes a preserved fault from verified absence", async () => {
  const state = { state: "preserved" as const, reason: "fault" as const, snapshots: [] }
  const fetched = answer(state, 409)
  expect(await api.artifactAnnotationStatus("p", "folder/page.html")).toEqual(state)
  expect(fetched.mock.calls[0]?.[0]).toBe(
    "/api/projects/p/artifacts/folder%2Fpage.html/records/annotations-v1/status",
  )
  answer({ state: "absent", snapshots: [] }, 404)
  await expect(api.artifactAnnotationStatus("p", "folder/page.html")).rejects.toBeInstanceOf(
    ApiError,
  )
  answer({ state: "absent", snapshots: [] }, 409)
  await expect(api.artifactAnnotationStatus("p", "folder/page.html")).rejects.toBeInstanceOf(
    ApiError,
  )
  answer({ state: "absent", snapshots: [] })
  expect(await api.artifactAnnotationStatus("p", "folder/page.html")).toEqual({
    state: "absent",
    snapshots: [],
  })
})

test("standalone upgrade and immutable evidence use only the artifact route", async () => {
  const fetched = answer({ state: "ready", snapshots: [{ id: "baseline", entries: [] }] })
  await api.upgradeArtifactAnnotations("p", "folder/page.html")
  expect(fetched.mock.calls[0]?.[1]?.method).toBe("POST")
  expect(fetched.mock.calls[0]?.[0]).toBe(
    "/api/projects/p/artifacts/folder%2Fpage.html/records/annotations-v1/upgrade",
  )
  expect(
    api.artifactAnnotationUrl("p", "folder/page.html", {
      snapshot: "baseline",
      entry: "comments-1",
      asset: "file 1",
    }),
  ).toBe(
    "/api/projects/p/artifacts/folder%2Fpage.html/records/annotations-v1/snapshots/baseline/comments-1/assets/file%201",
  )
})

test("standalone agent context retains its current source revision", async () => {
  const fetched = answer({ ok: true, revision: "sha256:shown", folder: "/local/project" })
  const context = await api.artifactContext({ scope: "project", id: "p" }, "folder/page.html")
  expect(context.revision).toBe("sha256:shown")
  expect(fetched.mock.calls[0]?.[0]).toBe(
    "/api/projects/p/artifacts/folder%2Fpage.html/agent-context",
  )
})

test("artifactsOverview reads /api/artifacts and keeps the projects", async () => {
  const fetched = answer({ ok: true, projects: [{ id: "p", name: "p", lasting: [] }] })
  expect(await api.artifactsOverview()).toEqual({
    projects: [{ id: "p", name: "p", lasting: [] }],
  } as never)
  expect(fetched.mock.calls[0]?.[0]).toBe("/api/artifacts")
})

test("lastingHistory names the artifact in the project's route, encoded", async () => {
  const fetched = answer({
    ok: true,
    entries: [{ sha: "a", at: 1, subject: "s" }],
    truncated: false,
  })
  expect(await api.lastingHistory("site~1", "app-model")).toEqual({
    entries: [{ sha: "a", at: 1, subject: "s" }],
    truncated: false,
  })
  expect(fetched.mock.calls[0]?.[0]).toBe("/api/projects/site~1/artifacts/app-model/history")
  await api.lastingHistory("a/b c", "x")
  expect(fetched.mock.calls[1]?.[0]).toBe("/api/projects/a%2Fb%20c/artifacts/x/history")
})

test("keepArtifact posts the request to the project's keep route and answers what was kept", async () => {
  const fetched = answer({
    ok: true,
    name: "n",
    where: "repository",
    path: ".qualitylayer/artifacts/n",
    files: 2,
  })
  const request = {
    name: "n",
    title: "N",
    purpose: "Shows n.",
    where: "repository" as const,
    from: { task: "p~t", draft: "d" },
  }
  expect(await api.keepArtifact("p", request)).toEqual({
    name: "n",
    where: "repository",
    path: ".qualitylayer/artifacts/n",
    files: 2,
  })
  const [path, init] = fetched.mock.calls[0] ?? []
  expect(path).toBe("/api/projects/p/artifacts/keep")
  expect(init?.method).toBe("POST")
  expect(JSON.parse(String(init?.body))).toEqual(request)
})

test("a refusal becomes an ApiError with the server's words and status", async () => {
  answer({ ok: false, error: { code: "bad_args", message: "name already exists" } }, 400)
  const failure = await api
    .keepArtifact("p", {
      name: "n",
      title: "N",
      purpose: "",
      where: "mac",
      from: { personal: "o" },
    })
    .catch((cause) => cause)
  expect(failure).toBeInstanceOf(ApiError)
  expect((failure as ApiError).message).toBe("name already exists")
  expect((failure as ApiError).status).toBe(400)
  answer({ ok: false, error: { code: "no_task", message: "gone" } }, 404)
  const missing = await api.lastingHistory("p", "x").catch((cause) => cause)
  expect((missing as ApiError).code).toBe("no_task")
})
