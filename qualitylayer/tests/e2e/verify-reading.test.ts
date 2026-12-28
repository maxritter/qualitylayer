import { afterEach, expect, test } from "bun:test"
import { join } from "node:path"
import { folderDoc } from "../../src/core/docs/names.ts"
import type { TaskDetail } from "../../src/server/api.ts"
import { openReader } from "../helpers/app-by-selector.ts"
import { findChrome, launchChrome, type Page } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { fillVerify, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder } from "../helpers/walkedRepo.ts"
import { webExpect as browserExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
// The scripted walk to Verify's stop is shared: the final-approval fixture carries it on from there.
const walk = ladder({
  rungs: ["verify"],
  setup: async (fresh) => {
    fresh.env.QUALITYLAYER_CHROME = chrome as string
  },
})
let repo: TmpRepo
let server: Cockpit
const shots = process.env.QUALITYLAYER_VERIFY_REVIEW_SHOTS
afterEach(async () => {
  await server?.kill()
  repo?.cleanup()
})
const shot = async (page: Page, name: string) => {
  if (shots) await Bun.write(join(shots, `${name}.png`), await page.screenshot())
}
async function currentStep(page: Page, label: string) {
  const selector = `[data-testid=task-steps] nav button[data-step=${JSON.stringify(label.toLowerCase())}]`
  const target = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>el.getBoundingClientRect().width>0 && !el.closest('[hidden],[inert]'))`
  await page.waitFor(`Boolean(${target})`)
  await page.evaluate(`${target}.setAttribute('data-reading-step','true')`)
  await page.click('[data-reading-step="true"]')
  await page.evaluate(
    "document.querySelectorAll('[data-reading-step]').forEach(el=>el.removeAttribute('data-reading-step'))",
  )
}
async function outlineSnapshot(
  page: Page,
  heading: string,
  expectedContent: string,
): Promise<string | null> {
  return page.evaluate<string | null>(`(() => {
          if (!location.hash.endsWith('/02-implement.md')) return null
          const reader = [...document.querySelectorAll('[data-testid=document-workspace][data-full-size=true] [data-testid=doc-reader]')].find(el => {
            const rect = el.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0 && !el.closest('[hidden],[inert]')
          })
          const content = reader?.textContent ?? null
          return content?.includes(${JSON.stringify(heading)}) && content.includes(${JSON.stringify(expectedContent)}) ? content : null
        })()`)
}
async function readOutline(page: Page, heading: string, expectedContent: string): Promise<string> {
  let text: string | null = null
  await browserExpect
    .poll(
      async () => {
        text = await outlineSnapshot(page, heading, expectedContent)
        return text
      },
      { timeout: 45_000, intervals: [200] },
    )
    .not.toBeNull()
  if (text === null) throw new Error("the requested cards file did not produce a text snapshot")
  return text
}

test("the cards' reading captures the requested document through reader replacement", async () => {
  const browser = await launchChrome(chrome as string)
  try {
    const page = await browser.open("about:blank")
    const heading = "Implement: controlled reader replacement"
    await page.evaluate(`(() => {
      location.hash = '/task/controlled/03-verify.md'
      document.body.innerHTML = '<div data-testid="document-workspace" data-full-size="true"><div data-testid="doc-reader">Review: Slice 1</div></div>'
    })()`)
    const oldMatch =
      "[...document.querySelectorAll('[data-testid=doc-reader],[data-testid=record-reader]')].find(el=>el.getBoundingClientRect().width>0&&el.textContent.includes('Slice 1'))"
    await page.waitFor(`Boolean(${oldMatch})`)
    await page.evaluate("document.querySelector('[data-testid=doc-reader]').remove()")
    await expect(page.evaluate<string>(`${oldMatch}.textContent`)).rejects.toThrow("textContent")
    expect(await outlineSnapshot(page, heading, "Slice 1")).toBeNull()
    await page.evaluate(
      `document.querySelector('[data-testid=document-workspace]').innerHTML = '<div data-testid="doc-reader">${heading}: Slice 1</div>'`,
    )
    expect(await outlineSnapshot(page, heading, "Slice 1")).toBeNull()
    await page.evaluate(`(() => {
      location.hash = '/task/controlled/02-implement.md'
      document.querySelector('[data-testid=document-workspace]').innerHTML = '<div data-testid="doc-reader">Review: Slice 1</div>'
    })()`)
    expect(await outlineSnapshot(page, heading, "Slice 1")).toBeNull()
    await page.evaluate(`(() => {
      const reader = document.querySelector('[data-testid=doc-reader]')
      const content = ${JSON.stringify(`${heading}\nSlice 1: the requested document`)}
      Object.defineProperty(reader, 'textContent', {get() {
        queueMicrotask(() => reader.remove())
        return content
      }})
    })()`)
    expect(await readOutline(page, heading, "Slice 1")).toBe(
      `${heading}\nSlice 1: the requested document`,
    )
    expect(await page.evaluate("document.querySelector('[data-testid=doc-reader]')")).toBeNull()
  } finally {
    await browser.close()
  }
})

async function fixture(phase: "verify" | "yours") {
  await ensureBuilt()
  const walked =
    phase === "verify"
      ? await walk.at("verify")
      : await walk.derive("yours", "verify", { build: true, onlyYou: true, stopAt: "final" })
  repo = walked.repo
  const trace = walked.trace
  expect(trace.final.json.phase).toBe(phase === "yours" ? "final" : "verify")
  const dir = taskFolder(repo.repo, trace.taskSlug)
  if (phase === "yours") {
    await fillVerify(trace.final.json)
    expect((await repo.run(["gate", "open", "final"])).json.ok).toBe(true)
  }
  server = await startCockpit(repo)
  const listed = (await server.json("/api/tasks")).tasks as { id: string }[]
  const id = listed[0]?.id ?? ""
  const detail = async () =>
    (await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task as TaskDetail
  expect((await detail()).stage).toBe("verify")
  return {
    dir,
    id,
    detail,
    base: `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}`,
  }
}

test("Verify normal and full reading keep the composed header clear and its stop confirmation reachable", async () => {
  const { base, detail } = await fixture("verify")
  const browser = await launchChrome(chrome as string, {
    window: { width: 1440, height: 900 },
  })
  try {
    const page = await browser.open(`${base}/verify`)
    await page.waitFor("document.querySelector('[data-testid=interaction-workspace]')")
    // Both desktop panes stay open for the scarce central header space.
    await page.evaluate(
      "localStorage.setItem('qualitylayer-sidebar-width','232'); localStorage.setItem('qualitylayer-rail-width','320')",
    )
    const toggle = "[data-testid=sidebar-button]"
    if (
      !(await page.evaluate<boolean>(
        "document.querySelector('[data-testid=task-view]').dataset.rail === 'open'",
      ))
    )
      await page.click(toggle)
    for (const width of [1440, 1024])
      for (const theme of ["light", "dark"]) {
        await page.viewport(width, width === 1024 ? 720 : 900)
        await page.evaluate(
          `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
        )
        for (const full of [false, true]) {
          if (full) await openReader(page, "03-verify.md")
          else await currentStep(page, "Verify")
          await page.waitFor("document.querySelector('[data-testid=interaction-agent-chip]')")
          expect(await page.evaluate<number>("innerWidth")).toBe(width)
          await shot(page, `verify-${width}-${theme}-${full ? "full" : "normal"}`)
          const fit = await page.evaluate<{
            overlap: string[]
            clipped: boolean
            overflow: number
            chip: boolean
          }>(`(() => {
          const chip = [...document.querySelectorAll('[data-testid=interaction-agent-chip]')].find(el=>el.getClientRects().length)
          if (!chip) return {chip:false,overlap:[],clipped:false,overflow:document.documentElement.scrollWidth-innerWidth}
          const r=chip.getBoundingClientRect(); const hit=(a,b)=>a.left<b.right-.5&&b.left<a.right-.5&&a.top<b.bottom-.5&&b.top<a.bottom-.5
          const peers=[...document.querySelectorAll('[data-testid=task-head] button:not([data-testid=interaction-agent-chip]),[data-testid=task-steps] nav button')].filter(el=>el.getClientRects().length)
          const overlap=peers.filter(el=>hit(r,el.getBoundingClientRect())).map(el=>el.getAttribute('aria-label')||el.textContent)
          // Only a drawn name can be clipped; hidden names remain in the chip's label.
          const b=chip.querySelector('b'); const name=b&&b.getClientRects().length?b.getBoundingClientRect():null
          return {chip:true,overlap,clipped:name!==null&&(name.left<r.left||name.right>r.right),overflow:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)}
        })()`)
          expect(fit).toEqual({ chip: true, overlap: [], clipped: false, overflow: 0 })
        }
      }
    // Verify asks nothing of the person (QualityLayer 13.0 retired Stop checking and review, which accepted
    // open checks): no control leaves Verify early, and the task stays at Verify.
    expect(
      await page.evaluate<boolean>(
        "![...document.querySelectorAll('button,[role=menuitem]')].some(el => /stop checking/i.test(el.textContent ?? ''))",
      ),
    ).toBe(true)
    expect(await page.evaluate<boolean>("document.querySelector('[role=dialog]') === null")).toBe(
      true,
    )
    expect((await detail()).stage).toBe("verify")
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
  }
})

/** The result as a document, the way the person opens it: its row in Files. */
async function openVerifyFile(page: Page) {
  if (
    !(await page.evaluate<boolean>(
      "document.querySelector('[data-testid=task-view]').dataset.rail === 'open'",
    ))
  )
    await page.click("[data-testid=sidebar-button]")
  await page.click("#rs-tab-files")
  await page.waitFor("document.querySelector('[data-testid=files-tab]')")
  await page.evaluate(
    "[...document.querySelectorAll('[data-testid=files-tab] button')].find(el=>el.textContent.includes('03-verify.md')).click()",
  )
}

test("the pending review of Verify reads its summary and historical records without deciding or changing its gate", async () => {
  const { base, dir, detail } = await fixture("yours")
  const reviewFile = folderDoc("verify")
  const before = await detail()
  const pending = before.items?.filter((item) => item.step === "verify" && item.state === "open")
  expect(pending?.length).toBeGreaterThan(0)
  const frame = await Bun.file(join(dir, "01-plan.md")).text()
  const plan = await Bun.file(join(dir, "02-implement.md")).text()
  const browser = await launchChrome(chrome as string, {
    window: { width: 1440, height: 900 },
  })
  try {
    const page = await browser.open(`${base}/verify`)
    await page.waitFor(
      "document.querySelector('[data-testid=step-page][data-step=verify] [data-testid=stop-document]')?.getBoundingClientRect().width > 0",
    )
    const locked = async () => {
      expect(
        (await detail()).items?.filter((item) => item.step === "verify" && item.state === "open"),
      ).toEqual(pending)
      const gate = (await detail()).gate
      expect(gate?.decision).toBe("pending")
      for (const key of ["id", "target", "revision", "opened", "settled", "locked"] as const)
        expect(gate?.[key]).toEqual(before.gate?.[key])
    }
    await locked()
    await shot(page, "review-pending-before-reading")
    await openVerifyFile(page)
    await page.waitFor(
      `decodeURIComponent(location.hash).endsWith('/${reviewFile}') && document.querySelector('[data-testid=task-head] h1')?.textContent === '${reviewFile}' && document.querySelector('[data-testid=doc-reader]')?.getClientRects().length`,
    )
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=task-head] h1').textContent",
      ),
    ).toBe(reviewFile)
    expect(
      await page.evaluate<string>("document.querySelector('[data-testid=doc-reader]').textContent"),
    ).toContain("version")
    const summary = await page.evaluate<string>(
      "document.querySelector('[data-testid=doc-reader]').textContent",
    )
    await shot(page, "review-document-before-confirmation")
    await locked()
    await page.click('[data-testid=task-head] button[aria-label="Back to Verify"]')
    await page.waitFor(
      "document.querySelector('[data-testid=step-page][data-step=verify] [data-testid=stop-document]')?.getClientRects().length",
    )
    expect(
      await page.evaluate<number>(
        "[...document.querySelectorAll('[data-testid=review-approval-actions] button')].filter(el=>el.textContent.trim()==='Approve result').length",
      ),
    ).toBe(1)
    await locked()
    await currentStep(page, "Verify")
    await page.waitFor(
      "document.querySelector('[data-testid=step-page][data-step=verify] [data-testid=stop-document]')?.getClientRects().length",
    )
    await openVerifyFile(page)
    await page.waitFor("document.querySelector('[data-full-size=true]')")
    await page.waitFor(
      "document.querySelector('[data-testid=doc-reader]')?.getBoundingClientRect().width > 0",
    )
    expect(
      await page.evaluate<string>("document.querySelector('[data-testid=doc-reader]').textContent"),
    ).toBe(summary)
    await locked()
    await shot(page, "review-files-before-confirmation")
    for (const width of [1440, 1024])
      for (const theme of ["light", "dark"]) {
        await page.viewport(width, 900)
        await page.evaluate(
          `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
        )
        expect(
          await page.evaluate<string>(
            "document.querySelector('[data-testid=doc-reader]').textContent",
          ),
        ).toBe(summary)
        expect(
          await page.evaluate<boolean>(
            "document.querySelector('[data-testid=doc-reader]').getBoundingClientRect().width > 0 && document.documentElement.scrollWidth <= innerWidth",
          ),
        ).toBe(true)
        await locked()
        await shot(page, `review-files-${width}-${theme}`)
      }
    await page.viewport(1440, 900)
    if (
      !(await page.evaluate<boolean>(
        "[...document.querySelectorAll('[data-testid=right-sidebar]')].some(el=>el.getBoundingClientRect().width>0&&!el.closest('[inert],[hidden]'))",
      ))
    )
      await page.press("]")
    await page.waitFor(
      "[...document.querySelectorAll('[data-testid=right-sidebar]')].some(el=>el.getBoundingClientRect().width>0&&!el.closest('[inert],[hidden]'))",
    )
    await page.click("#rs-tab-files")
    // Implement's file is a step's document the Files tab lists: opened to read, as a record of the build.
    await page.waitFor(
      "document.querySelector('[data-testid=files-tab] button[data-testid=document-row][data-step=implement]')",
    )
    await page.evaluate(
      "document.querySelector('[data-testid=files-tab] button[data-testid=document-row][data-step=implement]').setAttribute('data-review-record','true')",
    )
    await page.click('[data-review-record="true"]')
    const outlineHeading = plan.match(/^# (.+)$/m)?.[1]
    const firstSliceTitle = plan.match(/^\|\s*1\s*\|([^|]+)\|/m)?.[1]?.trim()
    expect(outlineHeading).toBeDefined()
    expect(firstSliceTitle).toBeDefined()
    expect(
      await readOutline(page, outlineHeading as string, firstSliceTitle as string),
    ).not.toContain("missing or outside")
    await shot(page, "review-implement-record")
    await currentStep(page, "Verify")
    await page.waitFor(
      "document.querySelector('[data-testid=step-page][data-step=verify] [data-testid=stop-document]')?.getBoundingClientRect().width>0",
    )
    await locked()
    expect(await Bun.file(join(dir, "01-plan.md")).text()).toBe(frame)
    expect(await Bun.file(join(dir, "02-implement.md")).text()).toBe(plan)
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
  }
})
