import { expect, test } from "bun:test"
import { join } from "node:path"
import type { Ctx } from "../../src/ctx.ts"
import { exportFile } from "../../src/server/export-files.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome()
const ctx = { env: { get: () => undefined } } as unknown as Ctx

test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "App HTML export and CLI artifact export switch light and dark themes in real Chrome",
  async () => {
    const repo = await tmpRepo()
    const browser = await launchChrome(chrome as string)
    try {
      const artifactHtml = `<!doctype html><html lang="en" data-theme="light"><head><meta charset="utf-8"><title>Month in Review</title><style>
        :root { --surface: rgb(250, 250, 250); --ink: rgb(17, 24, 39); }
        :root[data-theme="dark"] { --surface: rgb(15, 23, 42); --ink: rgb(241, 245, 249); }
        @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --surface: rgb(15, 23, 42); } }
        [data-theme="dark"] .card { border: 2px solid rgb(56, 189, 248); }
        [data-theme="light"] .card { border: 2px solid rgb(203, 213, 225); }
        .card { background: var(--surface); color: var(--ink); padding: 16px; }
      </style></head><body><main><div class="card" id="sample-card">Monthly metrics</div></main><script>
        window.__qlModes = [];
        window.addEventListener("ql:artifact-mode", (e) => window.__qlModes.push(e.detail.theme));
      </script></body></html>`

      // 1. App HTML export: an artifact with scripts keeps them; a Plan has a switch without any script.
      const appExport = await exportFile(ctx, {
        format: "html",
        title: "Month in Review",
        name: "month-in-review",
        pages: [{ title: "Month in Review", width: 1000, html: artifactHtml }],
      })
      expect(appExport.ok).toBe(true)
      if (!appExport.ok) return
      const appHtml = Buffer.from(appExport.data.base64, "base64").toString()
      expect(appHtml).toContain("default-src 'none'")

      const planExport = await exportFile(ctx, {
        format: "html",
        title: "Plan",
        name: "plan",
        pages: [{ title: "Plan", width: 800, kind: "document", html: "<h1>Plan</h1><p>Body</p>" }],
      })
      expect(planExport.ok).toBe(true)
      if (!planExport.ok) return
      const planHtml = Buffer.from(planExport.data.base64, "base64").toString()

      // 2. CLI `artifact export` vs `artifact pull`
      const created = await repo.run([
        "artifact",
        "new",
        "month-in-review",
        "--project",
        "--purpose",
        "Test standalone HTML export theme switch",
      ])
      expect(created.code).toBe(0)
      await Bun.write(join(repo.repo, "docs/artifacts/month-in-review.html"), artifactHtml)

      const pulledPath = join(repo.root, "pulled.html")
      const pulled = await repo.run([
        "artifact",
        "pull",
        "month-in-review",
        "--project",
        "--out",
        pulledPath,
      ])
      expect(pulled.code).toBe(0)
      expect(await Bun.file(pulledPath).text()).not.toContain("data-ql-theme-toggle")

      const cliOut = join(repo.root, "cli-export.html")
      const exported = await repo.run([
        "artifact",
        "export",
        "month-in-review",
        "--project",
        "--out",
        cliOut,
      ])
      expect(exported.code).toBe(0)
      const cliHtml = await Bun.file(cliOut).text()

      const server = Bun.serve({
        port: 0,
        fetch(req) {
          const url = new URL(req.url)
          const headers = { "content-type": "text/html; charset=utf-8" }
          if (url.pathname === "/app") return new Response(appHtml, { headers })
          if (url.pathname === "/plan") return new Response(planHtml, { headers })
          if (url.pathname === "/embed")
            return new Response('<iframe id="f" src="/cli"></iframe>', { headers })
          return new Response(cliHtml, { headers })
        },
      })
      const base = `http://127.0.0.1:${server.port}`
      try {
        // Verify App HTML export (artifact)
        const appPage = await browser.open(`${base}/app`)
        await appPage.waitFor("!!document.querySelector('#sample-card')")
        const readColors = () =>
          appPage.evaluate<{ bg: string; border: string }>(`(() => {
            const card = document.querySelector('#sample-card');
            const s = getComputedStyle(card);
            return { bg: s.backgroundColor, border: s.borderTopColor };
          })()`)
        expect(await readColors()).toEqual({
          bg: "rgb(250, 250, 250)",
          border: "rgb(203, 213, 225)",
        })
        await appPage.click("[data-ql-theme-toggle]")
        expect(await readColors()).toEqual({
          bg: "rgb(15, 23, 42)",
          border: "rgb(56, 189, 248)",
        })
        await appPage.evaluate("document.querySelector('[data-ql-theme-toggle]').focus()")
        await appPage.press(" ")
        expect(await readColors()).toEqual({
          bg: "rgb(250, 250, 250)",
          border: "rgb(203, 213, 225)",
        })

        // Verify App HTML export (Plan document)
        const planPage = await browser.open(`${base}/plan`)
        await planPage.waitFor("!!document.querySelector('[data-ql-theme-toggle]')")
        expect(
          await planPage.evaluate<string>(
            "getComputedStyle(document.documentElement).backgroundColor",
          ),
        ).toBe("rgb(255, 255, 255)")
        await planPage.click("[data-ql-theme-toggle]")
        expect(
          await planPage.evaluate<string>(
            "getComputedStyle(document.documentElement).backgroundColor",
          ),
        ).toBe("rgb(17, 19, 24)")

        // Verify CLI `artifact export` (click, reload persistence, keyboard Enter)
        const cliPage = await browser.open(`${base}/cli`)
        await cliPage.waitFor("!!document.querySelector('[data-ql-theme-toggle]')")
        expect(
          await cliPage.evaluate<string>(
            "document.querySelector('[data-ql-theme-toggle]').getAttribute('aria-pressed')",
          ),
        ).toBe("false")
        expect(await cliPage.evaluate<string>("document.documentElement.dataset.theme")).toBe(
          "light",
        )
        await cliPage.click("[data-ql-theme-toggle]")
        expect(
          await cliPage.evaluate<string>(
            "document.querySelector('[data-ql-theme-toggle]').getAttribute('aria-pressed')",
          ),
        ).toBe("true")
        expect(await cliPage.evaluate<string>("document.documentElement.dataset.theme")).toBe(
          "dark",
        )
        expect(await cliPage.evaluate<string[]>("window.__qlModes")).toContain("dark")

        // Re-open same origin -> localStorage keeps dark, keyboard Enter returns to light
        const cliReload = await browser.open(`${base}/cli`)
        // The saved theme applies once the page's script has read storage, not with the button.
        await cliReload.waitFor(
          "!!document.querySelector('[data-ql-theme-toggle]') && document.documentElement.dataset.theme === 'dark'",
        )
        await cliReload.evaluate("document.querySelector('[data-ql-theme-toggle]').focus()")
        await cliReload.press("Enter")
        expect(await cliReload.evaluate<string>("document.documentElement.dataset.theme")).toBe(
          "light",
        )

        // Hidden inside an iframe (window.parent !== window)
        const embedPage = await browser.open(`${base}/embed`)
        await embedPage.waitFor(
          "!!document.querySelector('#f')?.contentDocument?.querySelector('#sample-card')",
        )
        expect(
          await embedPage.evaluate<boolean>(
            "Boolean(document.querySelector('#f').contentDocument.querySelector('[data-ql-theme-toggle]')?.hidden)",
          ),
        ).toBe(true)
      } finally {
        server.stop(true)
      }
    } finally {
      await browser.close()
      repo.cleanup()
    }
  },
)
