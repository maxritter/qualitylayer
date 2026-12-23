import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as driver from "../helpers/chrome.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"

for (const failure of ["address", "socket", "permissions"] as const)
  test.concurrent(`failed Chrome ${failure} initialization removes its owned process and profile`, async () => {
    const root = mkdtempSync(join(tmpdir(), "ql-chrome-initialization-"))
    const metadata = join(root, "owned.json")
    const binary = fakeExecutable(
      root,
      `chrome-${failure}`,
      `
    const profile=process.argv.find(arg=>arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length);
    await Bun.write(${JSON.stringify(metadata)},JSON.stringify({pid:process.pid,profile}));
    ${failure === "address" ? "process.exit(7)" : failure === "socket" ? "console.error('DevTools listening on ws://127.0.0.1:9');setInterval(()=>{},1000)" : "const server=Bun.serve({hostname:'127.0.0.1',port:0,fetch(request,server){if(server.upgrade(request))return;return new Response('not found',{status:404})},websocket:{message(ws,raw){const request=JSON.parse(String(raw));ws.send(JSON.stringify({id:request.id,error:{message:'fixture permission failure'}}))}}});console.error('DevTools listening on ws://127.0.0.1:'+server.port);"}
  `,
    )
    try {
      await expect(launchChrome(binary)).rejects.toThrow(
        failure === "address"
          ? "exited"
          : failure === "socket"
            ? "socket did not open"
            : "fixture permission failure",
      )
      const owned = (await Bun.file(metadata).json()) as { pid: number; profile: string }
      expect(owned.profile).toContain("ql-test-chrome-")
      expect(existsSync(owned.profile)).toBe(false)
      expect(() => process.kill(owned.pid, 0)).toThrow()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

test.concurrent("navigation cancellation is distinct from browser and application errors", () => {
  const cancelled = (driver as unknown as { cancelledInterception?: (error: unknown) => boolean })
    .cancelledInterception
  expect(cancelled?.(new Error("Fetch.continueRequest: Invalid InterceptionId."))).toBe(true)
  expect(cancelled?.(new Error("Fetch.failRequest: Invalid InterceptionId."))).toBe(true)
  expect(cancelled?.(new Error("Fetch.continueRequest: permission denied"))).toBe(false)
  expect(cancelled?.(new Error("An application error: Invalid InterceptionId."))).toBe(false)
})

test.concurrent("browser actions are trusted input and hidden or covered controls cannot be clicked", async () => {
  const chrome = findChrome({ full: true })
  if (chrome === null) {
    expect(process.env.QUALITYLAYER_REQUIRE_RENDER).not.toBe("1")
    return
  }
  let generation = 0
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response(
        `<!doctype html><body data-generation="${++generation}"><button id="pick">Pick</button><input id="words"><button id="hidden" hidden>Hidden</button><button id="covered" style="position:absolute;left:30px;top:100px">Covered</button><div style="position:absolute;left:0;top:90px;width:500px;height:100px;background:white"></div><script>pick.onclick=e=>document.body.dataset.trusted=String(e.isTrusted); words.oninput=e=>document.body.dataset.words=e.target.value</script>`,
        { headers: { "content-type": "text/html" } },
      ),
  })
  const browser = await launchChrome(chrome)
  try {
    await browser.notificationPermission(`http://127.0.0.1:${server.port}`, "prompt")
    const page = await browser.open(
      `http://127.0.0.1:${server.port}`,
      "window.fixtureBeforeLoad = true",
    )
    await page.waitFor("document.querySelector('#pick')")
    expect(await page.evaluate<boolean>("window.fixtureBeforeLoad")).toBe(true)
    expect(await page.evaluate<string>("Notification.permission")).toBe("default")
    await browser.allowClipboard(`http://127.0.0.1:${server.port}`)
    expect(await page.evaluate<string>("Notification.permission")).toBe("default")
    expect(
      await page.evaluate<string>(
        "navigator.permissions.query({name:'clipboard-read'}).then(permission => permission.state)",
      ),
    ).toBe("granted")
    await page.click("#pick")
    expect(await page.evaluate<string>("document.body.dataset.trusted")).toBe("true")
    await page.type("#words", "The person's answer")
    expect(await page.evaluate<string>("document.body.dataset.words")).toBe("The person's answer")
    await page.type("#words", "A replacement answer", { replace: true })
    expect(await page.evaluate<string>("document.body.dataset.words")).toBe("A replacement answer")
    await expect(page.click("#hidden")).rejects.toThrow("hidden")
    await expect(page.click("#covered")).rejects.toThrow("covered")
    await expect(page.waitFor("Promise.resolve(false)", 250)).rejects.toThrow("never showed")
    const waiting = Date.now()
    await page.waitFor("new Promise(resolve => setTimeout(() => resolve(true), 250))", 2000)
    expect(Date.now() - waiting).toBeGreaterThanOrEqual(200)
    await page.evaluate("console.error('A captured console error')")
    await page.waitFor("true")
    expect(page.errors).toContain("A captured console error")
    expect(page.errorEvents).toContainEqual(
      expect.objectContaining({ source: "console", text: "A captured console error" }),
    )
    const before = await page.evaluate<string>("document.body.dataset.generation")
    await page.reload()
    expect(await page.evaluate<string>("document.body.dataset.generation")).not.toBe(before)
    expect(await page.evaluate<boolean>("window.fixtureBeforeLoad")).toBe(true)
    await page.click("#pick")
    expect(await page.evaluate<string>("document.body.dataset.trusted")).toBe("true")
  } finally {
    await browser.close()
    await server.stop(true)
  }
})

test.concurrent("a trusted click follows deferred layout changes caused by scrolling", async () => {
  const chrome = findChrome()
  if (chrome === null) throw new Error("Chrome is required")
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response(
        `<!doctype html><div style="height:1600px"></div><button id="target">Read the record</button><div style="height:1600px"></div><script>target.onclick=e=>document.body.dataset.clicked=String(e.isTrusted);const original=target.scrollIntoView.bind(target);target.scrollIntoView=options=>{original(options);queueMicrotask(()=>target.style.transform='translateY(150px)')};</script>`,
        { headers: { "content-type": "text/html" } },
      ),
  })
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 1000 } })
  try {
    const page = await browser.open(`http://127.0.0.1:${server.port}`)
    await page.waitFor("document.querySelector('#target')")
    await page.click("#target")
    expect(await page.evaluate<string>("document.body.dataset.clicked")).toBe("true")
  } finally {
    await browser.close()
    await server.stop(true)
  }
})

test.concurrent("browser pointer input follows a control that moves before the press", async () => {
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome required for this verification")
  const browser = await launchChrome(chrome)
  try {
    const page = await browser.open("about:blank")
    await page.evaluate(`(() => {
      document.body.innerHTML='<button id="moving" style="position:absolute;left:20px;top:20px;width:120px;height:40px">Pick</button>'
      const button=document.querySelector('#moving')
      button.addEventListener('mouseenter',()=>requestAnimationFrame(()=>button.style.left='240px'),{once:true})
      button.onclick=event=>document.body.dataset.picked=String(event.isTrusted)
    })()`)
    await page.click("#moving")
    expect(await page.evaluate<string>("document.body.dataset.picked")).toBe("true")
  } finally {
    await browser.close()
  }
})

test.concurrent("browser pointer input reaches a scaled sandbox iframe", async () => {
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome required for this verification")
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response(
        `<!doctype html><iframe id="frame" sandbox="allow-scripts" style="width:800px;height:600px;transform:scale(.5);transform-origin:top left" srcdoc="<html><body><p>Click anywhere</p><script>addEventListener('click',e=>parent.postMessage({clicked:e.isTrusted},'*'));parent.postMessage({ready:true},'*')</script></body></html>"></iframe><script>addEventListener('message',e=>{if(e.data.ready)document.body.dataset.ready='yes';if(e.data.clicked)document.body.dataset.iframe='trusted'})</script>`,
        { headers: { "content-type": "text/html" } },
      ),
  })
  const browser = await launchChrome(chrome)
  try {
    const page = await browser.open(`http://127.0.0.1:${server.port}`)
    await page.waitFor("document.body.dataset.ready === 'yes'")
    await page.click("#frame")
    await page.waitFor("document.body.dataset.iframe === 'trusted'", 3000)
  } finally {
    await browser.close()
    await server.stop(true)
  }
})

test.concurrent("a refused local request retains its URL and time for restart evidence", async () => {
  const chrome = findChrome()
  if (chrome === null) {
    expect(process.env.QUALITYLAYER_REQUIRE_RENDER).not.toBe("1")
    return
  }
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("Ready") })
  const url = `http://127.0.0.1:${server.port}/restart-probe`
  const browser = await launchChrome(chrome)
  try {
    const page = await browser.open(url)
    await page.waitFor("document.body.innerText === 'Ready'")
    await server.stop(true)
    const start = Date.now()
    await page.evaluate(`fetch(${JSON.stringify(url)}).catch(() => null)`)
    for (let n = 0; n < 20 && page.errorEvents.length === 0; n++) await Bun.sleep(50)
    expect(page.errorEvents).toContainEqual(
      expect.objectContaining({
        source: "network",
        url,
        text: "Failed to load resource: net::ERR_CONNECTION_REFUSED",
      }),
    )
    expect(page.errorEvents.find((error) => error.url === url)?.at).toBeGreaterThanOrEqual(start)
  } finally {
    await browser.close()
    await server.stop(true)
  }
})
