// bun src/serve.ts — serves the task list on http://localhost:3100.

import { tasks } from "./data.ts"
import { renderPage } from "./view.ts"

const port = Number(process.env.PORT ?? 3100)

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === "/styles.css") {
      return new Response(Bun.file(new URL("../public/styles.css", import.meta.url)))
    }
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tasks</title><link rel="stylesheet" href="/styles.css"></head><body>${renderPage(tasks)}</body></html>`
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } })
  },
})
console.log(`taskboard on http://localhost:${server.port}`)
