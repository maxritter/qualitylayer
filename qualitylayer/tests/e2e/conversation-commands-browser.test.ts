import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"

// The fixture page is built and served once; each client's cases (and the draft-limit cases) get a
// browser and page of their own and run side by side.
let dir = ""
let server: ReturnType<typeof Bun.serve> | undefined

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "ql-footer-browser-"))
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "../fixtures/browser/conversation-commands.tsx")],
    outdir: dir,
    target: "browser",
  })
  if (!built.success) throw new AggregateError(built.logs, "Footer fixture failed")
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/fixture.js")
        return new Response(Bun.file(join(dir, "conversation-commands.js")))
      if (path === "/fixture.css")
        return new Response(Bun.file(join(dir, "conversation-commands.css")), {
          headers: { "content-type": "text/css" },
        })
      if (path === "/app.css")
        return new Response(Bun.file(builtUiAssetPath("app.css.bundle")), {
          headers: { "content-type": "text/css" },
        })
      if (path.startsWith("/api/")) return Response.json([])
      return new Response(
        '<!doctype html><html><head><title>Footer acceptance</title><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/fixture.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
        { headers: { "content-type": "text/html" } },
      )
    },
  })
})

afterAll(async () => {
  await server?.stop(true)
  if (dir) await rm(dir, { recursive: true, force: true })
})

async function inBrowser(
  body: (
    page: Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["open"]>>,
    origin: string,
    evidence: string | undefined,
  ) => Promise<void>,
) {
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome required")
  const origin = (server as ReturnType<typeof Bun.serve>).url.origin
  const browser = await launchChrome(chrome, { window: { width: 1024, height: 720 } })
  try {
    const page = await browser.open(origin)
    const evidence = process.env.QUALITYLAYER_COMMAND_EVIDENCE
    if (evidence) await mkdir(evidence, { recursive: true })
    await body(page, origin, evidence)
  } finally {
    await browser.close()
  }
}

for (const agent of ["claude-code", "codex", "pi", "opencode"])
  test.concurrent(`native command menus fit ${agent} in both contexts without executing discovery or selection`, () =>
    inBrowser(async (page, origin, evidence) => {
      const openCase = async (url: string) => {
        await page.evaluate(
          `sessionStorage.clear();history.replaceState(null,"",${JSON.stringify(url)});true`,
        )
        await page.reload()
      }
      for (const context of ["workflow", "artifact"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 520]) {
            await openCase(`${origin}/?agent=${agent}&context=${context}&width=${width}`)
            await page.waitFor("!!document.querySelector('textarea')")
            await page.evaluate(`document.documentElement.dataset.theme='${theme}';true`)
            const prefix =
              agent === "codex"
                ? "$"
                : agent === "pi"
                  ? "/skill:"
                  : agent === "opencode"
                    ? "@"
                    : "/"
            await page.type("textarea", prefix)
            await page.waitFor("!!document.querySelector('.cv-command-menu [role=option]')")
            expect(await page.evaluate<number>("window.discoveries")).toBe(1)
            expect(await page.evaluate<number>("window.sent.length+window.commands.length")).toBe(0)
            expect(
              await page.evaluate<boolean>(
                "(() => {const menu=document.querySelector('.cv-command-menu'),r=menu.getBoundingClientRect(),p=document.querySelector('#root').firstElementChild.getBoundingClientRect();return menu.scrollWidth<=menu.clientWidth+1&&r.left>=p.left&&r.right<=p.right&&r.top>=0&&r.bottom<=innerHeight})()",
              ),
            ).toBe(true)
            expect(
              await page.evaluate<boolean>(
                "document.querySelector('.cv-command-menu').textContent.includes('deliberately long external skill description')",
              ),
            ).toBe(true)
            if (evidence && agent === "claude-code" && context === "workflow")
              await Bun.write(
                join(evidence, `commands-${agent}-${theme}-${width}.png`),
                await page.screenshot(),
              )
            await page.evaluate(
              "[...document.querySelectorAll('.cv-command-menu [role=option]')].find(e=>e.textContent.includes('external-review')).click();true",
            )
            expect(await page.evaluate<string>("document.querySelector('textarea').value")).toBe(
              `${prefix}external-review `,
            )
            expect(await page.evaluate<number>("window.sent.length+window.commands.length")).toBe(0)
            await page.evaluate(
              "document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));true",
            )
            expect(await page.evaluate<number>("window.sent.length")).toBe(1)
          }
    }))

test.concurrent("a draft over the limit keeps its text and files and offers to switch drafts, in both contexts", () =>
  inBrowser(async (page, origin, evidence) => {
    const openCase = async (url: string) => {
      await page.evaluate(
        `sessionStorage.clear();history.replaceState(null,"",${JSON.stringify(url)});true`,
      )
      await page.reload()
    }
    for (const context of ["workflow", "artifact"])
      for (const theme of ["light", "dark"])
        for (const width of [320, 520]) {
          await openCase(
            `${origin}/?agent=claude-code&context=${context}&width=${width}&draft-limit=1`,
          )
          await page.waitFor("!!document.querySelector('.cv-problem')")
          await page.evaluate(`document.documentElement.dataset.theme='${theme}';true`)
          expect(
            await page.evaluate<boolean>(
              "[...document.querySelectorAll('.cv-problem,.cv-note')].every(e=>e.scrollWidth<=e.clientWidth+1)",
            ),
          ).toBe(true)
          expect(
            await page.evaluate<boolean>(
              "document.querySelector('.cv-problem').textContent.includes('existing text and files are kept')",
            ),
          ).toBe(true)
          expect(
            await page.evaluate<boolean>(
              "[...document.querySelectorAll('button')].some(e=>e.textContent.includes('Switch drafts'))",
            ),
          ).toBe(true)
          if (evidence && context === "workflow")
            await Bun.write(
              join(evidence, `draft-limit-${theme}-${width}.png`),
              await page.screenshot(),
            )
        }
  }))

test("unconfirmed text can be copied or dismissed without resending or replacing a new draft", async () => {
  const { chromium } = await import("../helpers/chromium.ts")
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome required")
  const origin = (server as ReturnType<typeof Bun.serve>).url.origin
  const browser = await chromium.launch({ executablePath: chrome })
  try {
    for (const width of [390, 960])
      for (const theme of ["light", "dark"] as const) {
        const context = await browser.newContext({
          viewport: { width, height: 840 },
          colorScheme: theme,
        })
        await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin })
        const page = await context.newPage()
        await page.goto(`${origin}/?agent=antigravity&width=${width - 8}`)
        await page.evaluate((t) => {
          document.documentElement.dataset.theme = t
          document.documentElement.classList.toggle("dark", t === "dark")
        }, theme)
        const editor = page.getByRole("textbox")
        const message = "Check both totals and keep the original report in the project folder."
        await editor.fill(message)
        await editor.press("Enter")
        await page.getByText("Awaiting agent", { exact: true }).waitFor({ state: "attached" })
        await editor.fill("A separate draft")
        await page.clock.setFixedTime(new Date(Date.now() + 121_000))
        const notice = page.getByRole("region", { name: "Message delivery" })
        await notice.waitFor()
        await notice.getByRole("button", { name: "Copy text" }).click()
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(message)
        expect(await editor.inputValue()).toBe("A separate draft")
        const evidence = process.env.QUALITYLAYER_COMMAND_EVIDENCE
        if (evidence) {
          await mkdir(evidence, { recursive: true })
          await page.screenshot({ path: join(evidence, `delivery-${width}-${theme}.png`) })
        }
        expect(await notice.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
        await notice.getByRole("button", { name: "Dismiss delivery notice" }).focus()
        await page.keyboard.press("Enter")
        await notice.waitFor({ state: "detached" })
        expect(
          await page.evaluate(() => (window as unknown as { sent: string[] }).sent.length),
        ).toBe(1)
        await context.close()
      }
  } finally {
    await browser.close()
  }
})
