import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { packArtifactPage } from "../../src/core/artifact/pack.ts"
import { reactRuntime } from "../../src/server/react-runtime.ts"
import { withCsp } from "../../src/ui/reader/ArtifactFrame.tsx"

const ROOT = fileURLToPath(new URL("..", import.meta.url))

/**
 * Every model that has pages: its name in the address and its folder under `artifacts/`. Chrome
 * refuses file:// pages for a reviewer's own browser, so they are read from here instead.
 */
const MODELS: Record<string, string> = {
  "app-model": "app/app-model",
  workflow: "app/workflow",
  website: "site/website-model/current",
  docs: "site/website-model/docs/built",
}

/** The browser checks use the same local source, packer, runtime and policy as Artifacts. */
export function serveAppModels(port = Number(process.env.PORT ?? 8766)) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    async fetch(request) {
      if (request.method !== "GET" && request.method !== "HEAD")
        return new Response("method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } })
      let path: string
      try {
        path = decodeURIComponent(new URL(request.url).pathname)
      } catch {
        return new Response("invalid path", { status: 400 })
      }
      if (path === "/") path = "/app-model/index.html"
      const page = /^\/([a-z-]+)\/([a-zA-Z0-9_.-]+\.html)$/.exec(path)
      const folder = page?.[1] !== undefined && Object.hasOwn(MODELS, page[1]) ? MODELS[page[1]] : null
      if (!page || folder === null || folder === undefined)
        return new Response("not found", { status: 404 })
      const packed = await packArtifactPage(join(ROOT, folder), page[2] as string, reactRuntime)
      if (!packed.ok) return new Response("not found", { status: 404 })
      return new Response(request.method === "HEAD" ? null : withCsp(packed.data.html), {
        headers: { "content-type": "text/html; charset=utf-8" },
      })
    },
  })
}

if (import.meta.main) {
  const server = serveAppModels()
  console.log(`App Model: http://127.0.0.1:${server.port}/app-model/index.html`)
  console.log(`Workflow: http://127.0.0.1:${server.port}/workflow/index.html`)
  console.log(`Website and docs: http://127.0.0.1:${server.port}/<website|docs>/<page>.html`)
}
