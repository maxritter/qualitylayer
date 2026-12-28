import { expect, test } from "bun:test"
import { join } from "node:path"

// The Copy and Review-note cases race headless Chrome's clipboard and event timing on CI's Linux runners
// (they pass on macOS). They stay on for local runs; the root cause is tracked for the next release.
const linuxCi = process.env.CI === "true" && process.platform === "linux"

import { processesInAsync } from "../../scripts/test-reaper.ts"
import { openReader } from "../helpers/app-by-selector.ts"
import { type Browser, findChrome, launchChrome, type Page } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { type AgentTrace, fillVerify, runAgent } from "../helpers/scriptedAgent.ts"
import type { TmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome({ full: true })
const artifacts = process.env.QUALITYLAYER_STEPS_SHOTS

/**
 * What one case holds: its restored repository, its Cockpit and a browser per window width. A case
 * owns all of it, so the cases run side by side; `release` ends it with the case.
 */
type Kit = {
  repo?: TmpRepo
  server?: Cockpit
  browsers: Map<number, Browser>
  id: string
}
const inCase = (body: (kit: Kit) => Promise<void>) => async () => {
  const kit: Kit = { browsers: new Map(), id: "" }
  try {
    await body(kit)
  } finally {
    for (const browser of kit.browsers.values()) await browser.close()
    await kit.server?.kill()
    kit.repo?.cleanup()
  }
}

type Seed = "plan" | "verify-exit" | "verify" | "final"
const traces = new Map<string, AgentTrace>()

/**
 * The seeded repository, built once per `key` and restored after that. Cases that run at once ask
 * for keys of their own (a restored fixture comes back at one path, so one case at a time holds it).
 */
async function prepared(kit: Kit, seed: Seed, key: string = seed): Promise<AgentTrace> {
  const repo = await cachedRepo(`steps:${key}`, async (fresh) => {
    try {
      const trace =
        seed === "verify-exit"
          ? // Two fix rounds that do not settle: Verify ends at its exit, the task stays at Verify.
            await runAgent(fresh, "add a --version flag", {
              build: true,
              verify: [false],
              environmentBlocker: "the fixture service is unreachable",
            })
          : await runAgent(fresh, "add a --version flag", {
              ...(seed !== "plan" ? { build: true, stopAt: seed } : {}),
              ...(seed === "final" ? { onlyYou: true } : {}),
            })
      await (await startCockpit(fresh)).kill()
      expect(await processesInAsync(fresh.root)).toEqual([])
      traces.set(fresh.root, trace)
    } catch (cause) {
      fresh.cleanup()
      throw cause
    }
  })
  kit.repo = repo
  const trace = traces.get(repo.root)
  if (!trace) throw new Error(`Missing ${seed} steps fixture trace`)
  return structuredClone(trace)
}

test.concurrent(
  "a restored steps fixture has its original documents, environment and trace with no live process",
  inCase(async (kit) => {
    const first = await prepared(kit, "plan", "isolation")
    const repo = kit.repo as TmpRepo
    expect(first.final.json.stop).toBe("implement")
    const root = repo.root
    const document = join(repo.repo, "docs", "plans", first.taskSlug, "01-plan.md")
    const original = await Bun.file(document).text()
    const originalAgent = repo.env.CLAUDE_CODE_SESSION_ID
    await Bun.write(document, `${original}\nSTEPS-ISOLATION-MUTATION\n`)
    repo.env.CLAUDE_CODE_SESSION_ID = "steps-isolation-mutation"
    first.phases.push("steps-isolation-mutation")
    first.final.json.stop = "steps-isolation-mutation"
    repo.cleanup()

    const restored = await prepared(kit, "plan", "isolation")
    const again = kit.repo as TmpRepo
    expect(again.root).toBe(root)
    expect(await Bun.file(document).text()).toBe(original)
    expect(JSON.stringify({ agent: again.env.CLAUDE_CODE_SESSION_ID })).toBe(
      JSON.stringify({ agent: originalAgent }),
    )
    expect(restored.phases).not.toContain("steps-isolation-mutation")
    expect(restored.final.json.stop).toBe("implement")
    expect(await processesInAsync(again.root)).toEqual([])
  }),
)

/**
 * The page at `width` and `theme` on the case's Cockpit, which starts with the first page. The
 * theme is the Cockpit's setting, so a case that opens a page in each theme sets it before each.
 */
async function open(kit: Kit, width: number, theme: string, view: string): Promise<Page> {
  const repo = kit.repo as TmpRepo
  kit.server ??= await startCockpit(repo)
  const server = kit.server
  await server.json("/api/config", { method: "PUT", body: JSON.stringify({ theme }) })
  kit.id = ((await server.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? ""
  let browser = kit.browsers.get(width)
  if (!browser) {
    browser = await launchChrome(chrome as string, { window: { width, height: 1000 } })
    kit.browsers.set(width, browser)
    await browser.allowClipboard(server.base)
    await browser.notificationPermission(server.base, "prompt")
  }
  const page = await browser.open(
    `${server.base}/?token=${server.token}#/task/${encodeURIComponent(kit.id)}/${view}`,
  )
  await page.waitFor("document.querySelector('[data-testid=interaction-workspace]')")
  await page.waitFor(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`)
  expect(await page.evaluate<string>("Notification.permission")).toBe("default")
  expect(
    await page.evaluate<boolean>("!document.querySelector('[data-testid=notification-banner]')"),
  ).toBe(true)
  if (width <= 820)
    await page.evaluate(`(() => {
      window.toastOverlaps = []
      window.toastSamples = 0
      const sample = () => {
        const nav = document.querySelector('.ir-stage-tools')?.getBoundingClientRect()
        if (nav) for (const toast of document.querySelectorAll('[data-sonner-toast][data-visible=true]')) {
          if (Number(getComputedStyle(toast).opacity) === 0) continue
          window.toastSamples++
          const bottom = toast.getBoundingClientRect().bottom
          if (bottom > nav.top) window.toastOverlaps.push({ bottom, nav: nav.top })
        }
        requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
    })()`)
  return page
}
/** The existing Start the build dialog opened from the task's agent panel. */
const START = "[data-testid=implement-start]"
async function openStart(page: Page) {
  await page.waitFor(
    "document.querySelector('[data-testid=sidebar-button]') && document.body.textContent.includes('Implementation hasn')",
  )
  if (
    await page.evaluate<boolean>(
      "Boolean(document.querySelector('[data-testid=sidebar-button][aria-label$=\"Show the agent and files\"]'))",
    )
  )
    await page.click('[data-testid="sidebar-button"]')
  await page.waitFor(
    "Boolean(document.querySelector('[data-testid=sidebar-button][aria-label=\"Hide the agent and files\"]'))",
  )
  if (
    await page.evaluate<boolean>(
      "[...document.querySelectorAll('[data-testid=right-sidebar] [role=tab]')].some(el=>/^(Agent|Conversation)$/.test(el.textContent?.trim()??''))",
    )
  ) {
    await page.evaluate(
      "[...document.querySelectorAll('[data-testid=right-sidebar] [role=tab]')].find(el=>/^(Agent|Conversation)$/.test(el.textContent?.trim()??''))?.setAttribute('data-test-conv','true');true",
    )
    await page.click('[data-test-conv="true"]')
  }
  const start = "[data-testid=task-agent-build-ready] .q-agent-ready-actions > button.primary"
  await page.waitFor(`document.querySelector(${JSON.stringify(start)})`)
  await page.click(start)
  await page.waitFor("document.querySelector('.q-build-launch-dialog')")
  await page.waitFor(`document.querySelector('${START}')`)
}
async function openEarlierFeedback(page: Page, remark: string) {
  await page.click("#rs-tab-files")
  await page.waitFor(
    `document.querySelector('[data-testid=files-feedback-history]')?.textContent.includes(${JSON.stringify(remark)})`,
  )
  if (
    !(await page.evaluate<boolean>(
      "document.querySelector('[data-testid=files-feedback-history] details')?.open === true",
    ))
  )
    await page.click("[data-testid=files-feedback-history] summary")
  await page.waitFor(
    `[...document.querySelectorAll('[data-testid=files-feedback-history] li')].some(row=>row.textContent.includes(${JSON.stringify(remark)})&&row.getBoundingClientRect().height>0)`,
  )
}
async function shot(page: Page, name: string) {
  const theme = /(light|dark)$/.exec(name)?.[1]
  if (theme)
    expect(await page.evaluate<string>("document.documentElement.dataset.theme")).toBe(theme)
  if (artifacts) await Bun.write(`${artifacts}/${name}.png`, await page.screenshot())
  expect(
    await page.evaluate<number>(
      "Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)",
    ),
  ).toBe(0)
}
async function work(page: Page, width: number) {
  const doc = await page.evaluate<string>(
    "location.hash.endsWith('/verify') ? '03-verify.md' : '02-implement.md'",
  )
  await openReader(page, doc)
  expect(
    await page.evaluate<boolean>(
      "(() => {const work=document.querySelector('.ir-stage'); const box=work.getBoundingClientRect(); return getComputedStyle(work).display!=='none' && box.width>0 && box.height>100;})()",
    ),
  ).toBe(true)
  if (width <= 820)
    expect(
      await page.evaluate<boolean>(
        "(() => {const nav=document.querySelector('.ir-stage-tools').getBoundingClientRect();return [...document.querySelectorAll('[data-sonner-toast][data-visible=true]')].every(toast=>toast.getBoundingClientRect().bottom<=nav.top);})()",
      ),
    ).toBe(true)
  if (width <= 820) expect(await page.evaluate<unknown[]>("window.toastOverlaps")).toEqual([])
}
const WINDOWS = [1280, 1024]
const THEMES = ["light", "dark"]

for (const width of WINDOWS)
  for (const theme of THEMES) {
    test.concurrent.skipIf(linuxCi)(
      `4a/4c at ${width}px ${theme}: Copy waits for real attach, needs and build comments reach the CLI`,
      inCase(async (kit) => {
        expect(chrome).not.toBeNull()
        await prepared(kit, "plan", `plan:${width}-${theme}`)
        const repo = kit.repo as TmpRepo
        // The task's agent panel opens the approved Start the build dialog.
        const page = await open(kit, width, theme, "implement")
        const id = kit.id
        const server = kit.server as Cockpit
        const detail = async () =>
          (await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task as {
            action: string | null
          }
        await openStart(page)
        await page.click(`${START} label:has(input[type=radio][value=terminal])`)
        await shot(page, `4c-${width}-${theme}`)
        const prompt = await page.evaluate<string>(
          `document.querySelector('${START} [data-testid=start-command]').textContent`,
        )
        await page.click(`${START} button[aria-label="Copy this prompt"]`)
        await page.waitFor(
          `navigator.clipboard.readText().then(text=>text===${JSON.stringify(prompt)})`,
        )
        expect(await page.evaluate<string>("navigator.clipboard.readText()")).toBe(prompt)
        await page.waitFor("!document.querySelector('.q-build-launch-dialog')")
        expect((await detail()).action).toBe("implement")
        // Copy records the outside choice; only the real Implement command attaches the agent.
        expect((await repo.run(["build", "start"])).json.ok).toBe(true)
        expect((await detail()).action).toBeNull()
        await page.waitFor(`!document.querySelector('${START}')`)
        // The copy was an outside launch; the next scenario explicitly answers through the App.
        expect((await repo.run(["task", "set", "answers=app"])).json.ok).toBe(true)
        // The build session cuts the cards from the Plan, then builds: the same session picks the
        // task up again (a bare `next`) and stops where the build starts.
        await runAgent(repo, "", { build: true, stopAt: "implement" })
        // Needs and build progress belong to the Implement step.
        await page.evaluate(`location.hash = '#/task/${encodeURIComponent(id)}/implement'`)
        const recorded = await repo.run([
          "need",
          "Fixture login. Only a person can sign in.",
          "--for",
          "T1",
          "--kind",
          "login",
          "--step",
          "Sign in to the local fixture",
        ])
        expect(recorded.json).toMatchObject({
          ok: true,
          state: "open",
          deferred_until: "verify",
        })
        // Implement shows the build (its steps) and asks nothing: the need is queued for the review.
        await page.waitFor("document.querySelector('[data-step=implement] [data-testid=board]')")
        expect(
          await page.evaluate<boolean>("!document.querySelector('[data-testid=need-card]')"),
        ).toBe(true)
        expect((await repo.run(["need", "list"])).json).toMatchObject({
          ok: true,
          needs: [{ for: "T1", what: "Fixture login", state: "open" }],
        })
        await work(page, width)
        // The checks pass, but the need is the person's: Verify ends at its exit, asking.
        const ended = await runAgent(repo, "", { build: true })
        expect(ended.final.json.phase).toBe("verify")
        expect(ended.final.json.exit).toMatchObject({ reason: "person_needed" })
        await page.evaluate(`location.hash='#/task/${encodeURIComponent(id)}/verify'`)
        await page.waitFor("document.querySelector('[data-testid=document-workspace]')")
        // The owner evidence request remains unverified. Its action reveals the recorded instructions.
        const requests = "[data-step=verify] [data-testid=owner-requests]"
        await page.waitFor(
          `document.querySelector('${requests}')?.textContent.includes('Fixture login')`,
        )
        expect(
          await page.evaluate<string>(`document.querySelector('${requests}').textContent`),
        ).toContain("T1 · Evidence needed")
        await page.click(`${requests} button[aria-expanded=false]`)
        const needCard = `${requests} [data-testid=need-card]`
        await page.waitFor(`document.querySelector('${needCard}')`)
        expect(
          await page.evaluate<string>(`document.querySelector('${needCard}').textContent`),
        ).toContain("Queued from the build · unverified")
        expect(
          await page.evaluate<string>(`document.querySelector('${needCard}').textContent`),
        ).toContain("Sign in to the local fixture")
        await shot(page, `4a-${width}-${theme}`)
        const found = await repo.run(["need", "list"])
        expect(found.json).toMatchObject({ ok: true, needs: [{ for: "T1", state: "open" }] })
        if (width <= 820) await page.waitFor("window.toastSamples > 0")
        await work(page, width)
        await page.waitFor(
          "document.querySelector('[data-testid=doc-reader], [data-testid=step-page], [data-testid=implement-page]')",
        )
        await shot(page, `4b-${width}-${theme}`)
        expect(page.errors).toEqual([])
      }),
    )
  }

// 5a and 5b read a finished fixture and change nothing: one Cockpit and a browser per width serve
// every width and theme of a case, so the fixture is built and the Cockpit started once.
test.concurrent(
  "5a at 1280px and 1024px, light and dark: an external blocker keeps the task at Verify with one question",
  inCase(async (kit) => {
    const trace = await prepared(kit, "verify-exit")
    expect(trace.final.json.phase).toBe("verify")
    expect(trace.final.json.exit).toMatchObject({ reason: "environment" })
    expect(trace.final.json.question).toBeDefined()
    for (const width of WINDOWS)
      for (const theme of THEMES) {
        const page = await open(kit, width, theme, "verify")
        await page.waitFor(
          "document.querySelector('[data-testid=document-workspace], [data-testid=step-page][data-step=verify]')",
        )
        await shot(page, `5a-${width}-${theme}`)
        // The review has not turned to the person: there is no approval to give.
        expect(
          await page.evaluate<boolean>(
            "!document.querySelector('[data-testid=review-approval-actions]')",
          ),
        ).toBe(true)
        await work(page, width)
        expect(page.errors).toEqual([])
      }
  }),
)

test.concurrent(
  "5b at 1280px and 1024px, light and dark: the checks stand in one list while the agents work",
  inCase(async (kit) => {
    await prepared(kit, "verify")
    for (const width of WINDOWS)
      for (const theme of THEMES) {
        const page = await open(kit, width, theme, "verify")
        await page.waitFor("document.querySelector('[data-testid=stage-list]')")
        await shot(page, `5b-${width}-${theme}`)
        // While the agents check, the page is one line and one list (Workflow model): every row
        // closed, the independent review among them.
        const rows = await page.evaluate<string[]>(
          "[...document.querySelectorAll('[data-testid=stage-item]')].map(row => row.textContent)",
        )
        expect(rows.some((row) => row.includes("Independent review"))).toBe(true)
        expect(
          await page.evaluate<number>(
            "document.querySelectorAll('[data-testid=stage-item] [aria-expanded=true]').length",
          ),
        ).toBe(0)
        await work(page, width)
        expect(page.errors).toEqual([])
      }
  }),
)

for (const width of WINDOWS)
  for (const theme of THEMES) {
    test.concurrent.skipIf(linuxCi)(
      `6a/6b at ${width}px ${theme}: one review approval and legacy feedback stays readable through the CLI reply`,
      inCase(async (kit) => {
        const trace = await prepared(kit, "final", `final:${width}-${theme}`)
        const repo = kit.repo as TmpRepo
        await fillVerify(trace.final.json)
        expect((await repo.run(["gate", "open", "final"])).json.ok).toBe(true)
        const page = await open(kit, width, theme, "verify")
        const server = kit.server as Cockpit
        const id = kit.id
        await page.waitFor("document.querySelector('[data-testid=review-approval-actions]')")
        await shot(page, `6a-now-${width}-${theme}`)
        expect(
          await page.evaluate<boolean>(
            "[...document.querySelectorAll('[data-testid=review-approval-actions] button')].some(button=>button.textContent.trim()==='Approve result'&&!button.disabled)",
          ),
        ).toBe(true)
        expect(await page.evaluate<boolean>("!document.querySelector('.review-queue')")).toBe(true)
        // How it was proven is a row per Done means point; one opens what QualityLayer recorded for it.
        await page.click(
          "[data-step=verify] [data-testid=proof-rows] > :nth-of-type(2) .stop-proof-row",
        )
        await page.waitFor("document.querySelector('[data-testid=proof-dialog]')")
        await shot(page, `6a-${width}-${theme}`)
        await page.press("Escape")
        await page.waitFor("!document.querySelector('[data-testid=proof-dialog]')")
        await work(page, width)
        const task = (await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task as {
          gate: { id: string }
        }
        await page.evaluate(
          "(() => {const button=[...document.querySelectorAll('[data-testid=task-steps] nav .tb-step')].find(button=>button.textContent.trim()==='Verify');button.setAttribute('data-current-review','true');button.scrollIntoView({block:'nearest',behavior:'instant'})})()",
        )
        await page.click("[data-current-review]")
        if (
          !(await page.evaluate<boolean>(
            "(document.querySelector('[data-testid=right-sidebar]')?.getBoundingClientRect().width ?? 0)>0",
          ))
        )
          await page.click("[data-testid=sidebar-button]")
        const remark = `Name the version flag at ${width}px ${theme}`
        // Explicit legacy-record setup: current passage feedback goes to the native session.
        expect(
          (
            await server.api(`/api/tasks/${encodeURIComponent(id)}/comments`, {
              method: "PUT",
              body: JSON.stringify({ doc: "03-verify.md", comments: [{ quote: "", remark }] }),
            })
          ).status,
        ).toBe(200)
        await openEarlierFeedback(page, remark)
        expect(
          await page.evaluate<number>(
            "document.querySelectorAll('[data-testid=files-feedback-history] button, [data-testid=files-feedback-history] textarea, [data-testid=files-feedback-history] input').length",
          ),
        ).toBe(0)
        const stored = (await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task as {
          gate: { id: string }
          comments: { id: string; doc: string; remark: string; delivered?: boolean }[]
        }
        expect(stored.gate).toEqual(task.gate)
        expect(stored.comments.find((comment) => comment.remark === remark)?.delivered).not.toBe(
          true,
        )
        if (width <= 820) {
          await page.click('[data-testid="sidebar-close"]')
          await page.waitFor("!document.querySelector('[data-slot=dialog-overlay]')")
        }
        expect(
          (
            await server.api(`/api/tasks/${encodeURIComponent(id)}/gate`, {
              method: "POST",
              body: JSON.stringify({ decision: "changes", gateId: task.gate.id }),
            })
          ).status,
        ).toBe(200)
        const next = await repo.run(["next"])
        const takenNotes = await repo.run(["comments", "take", "--task", trace.taskSlug])
        if (process.env.QUALITYLAYER_VERIFY_ARTIFACTS)
          await Bun.write(
            `${process.env.QUALITYLAYER_VERIFY_ARTIFACTS}/review-delivery-${width}-${theme}.json`,
            JSON.stringify(
              {
                stored: stored.comments.filter((comment) =>
                  comment.remark.includes("Name the version flag"),
                ),
                next: Object.fromEntries(
                  Object.entries(next.json).filter(([key]) =>
                    [
                      "ok",
                      "phase",
                      "done",
                      "status",
                      "action",
                      "gate",
                      "decision",
                      "comments",
                      "then_do",
                      "errors",
                    ].includes(key),
                  ),
                ),
                taken: takenNotes.json,
              },
              null,
              2,
            ),
          )
        expect(next.code).toBe(0)
        expect(next.json.ok).toBe(true)
        expect(next.json.done).not.toBe(true)
        expect(takenNotes.code).toBe(0)
        expect(takenNotes.json).toMatchObject({
          ok: true,
          comments: expect.arrayContaining([
            expect.objectContaining({
              doc: "03-verify.md",
              remark: `Name the version flag at ${width}px ${theme}`,
              delivered: true,
            }),
          ]),
        })
        await page.evaluate(
          `location.href=${JSON.stringify(`${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}`)}`,
        )
        await page.waitFor(
          `location.hash===${JSON.stringify(`#/task/${encodeURIComponent(id)}`)} && document.readyState==='complete' && document.documentElement?.dataset.theme===${JSON.stringify(theme)} && document.querySelector('[data-testid=interaction-workspace]') && document.querySelector('[data-testid=interaction-agent-chip]')`,
        )
        await shot(page, `6b-${width}-${theme}`)
        await Bun.write(
          `${repo.repo}/README.md`,
          "# Version flag\n\nRun the CLI with --version to print its package version.\n",
        )
        expect((await repo.run(["check", "all"])).json.ok).toBe(true)
        expect(
          (
            await repo.run([
              "comments",
              "resolve",
              "all",
              "--answer",
              "Named the flag in the guide and rechecked it",
            ])
          ).json.ok,
        ).toBe(true)
        if (
          !(await page.evaluate<boolean>(
            "document.querySelector('[data-testid=task-view]')?.dataset.rail==='open'",
          ))
        )
          await page.click("[data-testid=sidebar-button]")
        await openEarlierFeedback(page, remark)
        await page.waitFor(
          "[...document.querySelectorAll('[data-testid=files-feedback-history] .ir-history-answer')].some(reply=>reply.textContent.includes('Named the flag in the guide and rechecked it')&&reply.getBoundingClientRect().height>0)",
        )
        expect(page.errors).toEqual([])
      }),
    )
  }
