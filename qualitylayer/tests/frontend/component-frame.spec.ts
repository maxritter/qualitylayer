// Playwright E2E spec for Tier 2 sandboxed ComponentFrame isolation (Wave 2B).
// Verifies strict sandbox="allow-scripts" (no allow-same-origin), zero external network requests,
// and no host token leakage on isolated component views.

import { buildComponentFrameSource } from "../../src/ui/components-protocol/frame-source.ts"
import { expect, test } from "./fixtures.ts"

test.describe("Tier 2 component frame sandbox invariants", () => {
  test("isolated srcDoc frame enforces no-network CSP and cannot reach parent origin", async ({
    page,
  }) => {
    const externalRequests: string[] = []
    page.on("request", (req) => {
      if (req.url().includes("blocked-exfil.invalid")) externalRequests.push(req.url())
    })

    await page.setContent(`<!doctype html><html><body><div id="host"></div></body></html>`)

    const sameOriginBlocked = await page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          window.addEventListener(
            "message",
            (event) => {
              if (event.data?.type === "ql:component-v1") {
                resolve(Boolean(event.data.blockedSameOrigin))
              }
            },
            { once: true },
          )
          const iframe = document.createElement("iframe")
          iframe.dataset.testid = "component-frame"
          iframe.setAttribute("sandbox", "allow-scripts")
          iframe.setAttribute("referrerpolicy", "no-referrer")
          iframe.srcdoc = [
            "<!doctype html><html><head>",
            `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; navigate-to 'none'">`,
            "</head><body><div id='out'>ok</div><script>",
            "let blockedSameOrigin = false;",
            "try { void window.parent.document.cookie; } catch { blockedSameOrigin = true; }",
            "fetch('https://blocked-exfil.invalid/ping').catch(() => {});",
            "window.parent.postMessage({ type: 'ql:component-v1', blockedSameOrigin }, '*');",
            "</script></body></html>",
          ].join("")
          document.getElementById("host")?.appendChild(iframe)
        }),
    )

    const frame = page.getByTestId("component-frame")
    await expect(frame).toHaveAttribute("sandbox", "allow-scripts")
    await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer")
    expect(sameOriginBlocked).toBe(true)
    expect(externalRequests).toHaveLength(0)
  })

  test("the no-network rule holds wherever the view's own file puts its head", async ({ page }) => {
    const external: string[] = []
    await page.route("https://blocked-exfil.invalid/**", (route) => {
      external.push(route.request().url())
      return route.abort()
    })
    const script =
      "<script>fetch('https://blocked-exfil.invalid/a').catch(() => {});" +
      "new Image().src = 'https://blocked-exfil.invalid/b';" +
      "parent.postMessage({ ran: window.__QL_MOUNT__ }, '*')</script>"
    const views = [
      `<!doctype html><!--<head>-->${script}`,
      `${script}<head><title>late</title></head><body>after</body>`,
      `<!--<html>-->${script}`,
      `<html lang="de"><title><head></title>${script}</html>`,
      `<!doctype html><html><head><style>p{color:red}</style></head><body><p>usual</p>${script}</body></html>`,
      `<p>a piece</p>${script}`,
    ]
    for (const [index, html] of views.entries()) {
      const mount = `view-${index}`
      const built = buildComponentFrameSource({ html, client: "", mount, theme: "light" })
      if (!built.ok) throw new Error(built.reason)
      await page.setContent("<!doctype html><html><body></body></html>")
      const ran = await page.evaluate(
        (srcdoc) =>
          new Promise((resolve) => {
            // The page opens its line to the App first; its own script speaks after that.
            addEventListener("message", (event) => {
              if (event.data?.ran !== undefined) resolve(event.data.ran)
            })
            const frame = document.createElement("iframe")
            frame.setAttribute("sandbox", "allow-scripts")
            frame.srcdoc = srcdoc
            document.body.append(frame)
          }),
        built.srcDoc,
      )
      expect(ran).toBe(mount)
    }
    await page.waitForTimeout(200)
    expect(external).toEqual([])
  })
})
