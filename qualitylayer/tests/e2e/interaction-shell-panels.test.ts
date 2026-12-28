import { expect, test } from "bun:test"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { recordCall } from "../../src/core/live/record.ts"
import { ok, realCtx } from "../../src/ctx.ts"
import { waitForQuestion } from "../helpers/app-by-selector.ts"
import { findChrome, launchChrome, type Page } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { openTerminalPlanAlternate, terminalPlanControlsScript } from "../helpers/launch-options.ts"
import { leaveAtPlan, runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

/** An option of a menu that is open: a closed menu stays in the page, hidden, with its options. */
const LIVE_OPTION = '[role="option"]:not([data-closed] [role="option"])'

async function chooseBuildLocation(page: Page, destination: "app" | "terminal") {
  const name = destination === "app" ? "In the App" : "In my own agent"
  await page.evaluate(`(() => {
    const group = document.querySelector('[role=dialog] [data-testid=implement-start] [role=radiogroup][aria-label="Build: where the agent runs"]')
    if (!group) throw new Error('The build location group is missing')
    const choices = [...group.querySelectorAll('[role=radio],input[type=radio]')].filter(radio => {
      const label = radio.getAttribute('aria-label') || (radio.getAttribute('aria-labelledby') || '').split(/\\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ')
      return label.trim() === ${JSON.stringify(name)}
    })
    if (choices.length !== 1) throw new Error('Expected one accessible build location: ' + ${JSON.stringify(name)})
    const radio = choices[0]
    if (radio.disabled || radio.getAttribute('aria-disabled') === 'true')
      throw new Error('Build location unavailable: ' + group.textContent)
    radio.setAttribute('data-public-launch-radio', ${JSON.stringify(destination)})
    ;(radio.closest('label') || radio).setAttribute('data-public-launch-location', ${JSON.stringify(destination)})
  })()`)
  await page.click(`[data-public-launch-location="${destination}"]`)
  const selected = `(() => {
    const radio = document.querySelector('[data-public-launch-radio="${destination}"]')
    return !!radio && (radio.checked === true || radio.getAttribute('aria-checked') === 'true')
  })()`
  await page.waitFor(selected)
  expect(await page.evaluate<boolean>(selected)).toBe(true)
}

for (const width of [1280, 1024])
  for (const theme of ["light", "dark"])
    test.concurrent(
      "quiet Plan at " +
        width +
        "px " +
        theme +
        " keeps one real choice, full reading and guarded header actions",
      async () => {
        const repo = await tmpRepo()
        let server: Awaited<ReturnType<typeof startCockpit>> | undefined
        let browser: Awaited<ReturnType<typeof launchChrome>> | undefined
        try {
          repo.env.CODEX_THREAD_ID = "quiet-planning-session"
          mkdirSync(join(repo.home, ".codex"), { recursive: true })
          const planned = await runAgent(repo, "add a --version flag", {
            answers: "app",
            gate: leaveAtPlan,
          })
          // The Plan's one engineering decision is the item the question below is about.
          const planPath = join(taskFolder(repo.repo, planned.taskSlug), "01-plan.md")
          await Bun.write(
            planPath,
            `${(await Bun.file(planPath).text()).trimEnd()}\n\n## Engineering decisions\n\n### Print the version as one plain line\n\nThe flag prints the bare version and a newline, so scripts can compare it.\n\n<!-- ql:decide d1 -->\n<!-- /ql:decide -->\n`,
          )
          const gate = (await repo.run(["gate", "open", "plan"])).json
          expect(gate.ok).toBe(true)
          expect(gate.chat_review).toEqual([])
          const asked = await repo.run([
            "question",
            "ask",
            "--batch",
            JSON.stringify({
              id: "real-choice",
              questions: [
                {
                  id: "format",
                  question: "Keep the published version output as one plain line?",
                  choices: ["Agree", "Change"],
                  recommended: 0,
                  points: [],
                  gate: "01-plan.md",
                  gateId: gate.gateId,
                  item: "plan:decision:d1",
                  about: { item: "plan:decision:d1" },
                },
              ],
            }),
          ])
          expect(asked.json.ok).toBe(true)
          // The CLI names the planner's session only when an agent process runs it; a CI runner has no
          // agent among the test's ancestors. Record the planner's call as its Codex process would.
          await recordCall(
            realCtx({ env: repo.env, cwd: repo.repo }),
            "question",
            ["ask"],
            ok({}),
            () => process.pid,
          )
          server = await startCockpit(repo)
          expect(
            (
              (await server.json("/api/subagents")).agents as { agent: string; runnable: boolean }[]
            ).some((agent) => agent.agent === "codex" && agent.runnable),
          ).toBe(true)
          const task = ((await server.json("/api/tasks")).tasks as { id: string }[])[0]
          if (!task) throw new Error("No task fixture")
          const fixtureServer = server
          const waitingTerminalLead = async () => {
            const record = (await fixtureServer.json(`/api/tasks/${encodeURIComponent(task.id)}`))
              .task as {
              outside?: { agent: string; phase: string; waiting: boolean }
            }
            expect(record.outside).toMatchObject({ agent: "codex", phase: "planning" })
            return record.outside?.waiting ? "Codex" : undefined
          }
          const executable = findChrome()
          if (!executable) throw new Error("Chrome is required")
          browser = await launchChrome(executable, {
            window: { width, height: width === 1024 ? 720 : 900 },
          })
          await browser.allowClipboard(server.base)
          // `launchChrome` pairs a `?token=` address (header, one-use code, session cookie) before it opens.
          const page = await browser.open(
            `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}/01-plan.md`,
          )
          await waitForQuestion(page)
          await page.waitFor("document.querySelector('[data-testid=question-batch]')")
          await page.evaluate(`(() => {
          window.__shellHttpFailures=[]
          window.__shellStartRecorded=false
          const original=window.fetch
          window.fetch=function(input,init) {
            const pending=original.call(this,input,init)
            void pending.then(async response=>{
              if(response.ok && init?.method==='POST' && new URL(response.url,location.href).pathname.endsWith('/start'))
                window.__shellStartRecorded=true
              if(!response.ok&&window.__shellHttpFailures.length<32)
                window.__shellHttpFailures.push({path:new URL(response.url,location.href).pathname,status:response.status,body:(await response.clone().text()).slice(0,2048)})
            }).catch(()=>{})
            return pending
          }
        })()`)
          await page.evaluate(
            "document.documentElement.dataset.theme=" +
              JSON.stringify(theme) +
              ";document.documentElement.classList.toggle('dark'," +
              (theme === "dark") +
              ")",
          )
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('[data-testid=batch-question]').length",
            ),
          ).toBe(1)
          await page.waitFor("document.querySelector('[data-testid=step-page]')")
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('[data-testid=approve-card],.ir-approval-footer').length",
            ),
          ).toBe(0)
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('[data-testid=question-batch]').length",
            ),
          ).toBe(1)
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('[data-testid=step-page]').length",
            ),
          ).toBe(1)
          // While the batch waits, the Plan below it is one row (Read the Plan), not a page under the card.
          expect(
            await page.evaluate<boolean>(`(() => {
            const card = document.querySelector('[data-testid=question-batch]')
            const doc = document.querySelector('[data-testid=step-page]')
            const row = document.querySelector('[data-testid=batch-doc]')
            return !!card && !!doc && !!row && doc.getBoundingClientRect().height === 0 &&
              !!(card.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)
          })()`),
          ).toBe(true)
          expect(
            await page.evaluate<string>(
              "document.querySelector('[data-testid=step-page]').textContent",
            ),
          ).toContain("Print the version as one plain line")
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('[data-testid=plan-review-actions]').length",
            ),
          ).toBe(1)
          const blockedApproval = await page.evaluate<boolean>(
            terminalPlanControlsScript(false, await waitingTerminalLead()),
          )
          if (!blockedApproval)
            console.info(
              "Blocked Plan controls",
              await page.evaluate(
                "[...document.querySelectorAll('[data-testid=plan-review-actions] button')].map(button=>({text:button.textContent.trim(),label:button.getAttribute('aria-label'),disabled:button.disabled}))",
              ),
            )
          expect(blockedApproval).toBe(true)
          await page.evaluate(
            "[...document.querySelectorAll('[data-testid=batch-choice]')].find(b=>b.textContent.includes('Agree')).setAttribute('data-public-answer','true')",
          )
          await page.click("[data-public-answer]")
          await page.waitFor(
            "document.querySelector('[data-testid=doc-reader],[data-testid=step-page]')&&!document.querySelector('[data-testid=question-batch]')",
          )
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('[data-testid=step-page]').length",
            ),
          ).toBe(1)
          // The answers are in: the page reads as itself again.
          expect(
            await page.evaluate<boolean>(
              "document.querySelector('[data-testid=step-page]').getBoundingClientRect().height > 0",
            ),
          ).toBe(true)
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('[data-testid=approve-card],.ir-approval-footer').length",
            ),
          ).toBe(0)
          const poll = await repo.run(["question", "poll"])
          expect(JSON.stringify(poll.json)).toContain("Agree")
          const waitingLead = await waitingTerminalLead()
          await page.waitFor(terminalPlanControlsScript(true, waitingLead))
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('[data-testid=plan-review-actions]').length",
            ),
          ).toBe(1)
          expect(
            await page.evaluate<boolean>(
              "document.querySelector('[data-testid=plan-review-actions]').closest('[data-testid=task-head]')!==null",
            ),
          ).toBe(true)
          // The Plan header's Give feedback is gone: marking words tells the agent through QuickAsk.
          expect(
            await page.evaluate<boolean>(
              "![...document.querySelectorAll('[data-testid=plan-review-actions] button')].some(b=>b.textContent==='Give feedback')",
            ),
          ).toBe(true)
          await page.click('button[aria-label^="Agent status ·"]')
          await page.waitFor("document.querySelector('[data-testid=status-panel-body]')")
          await page.press("Escape")
          await page.waitFor(
            "!document.querySelector('[data-testid=interaction-status-panel]')&&document.activeElement.matches('[data-testid=interaction-agent-chip]')",
          )
          expect(
            await page.evaluate<number>(
              "document.documentElement.scrollWidth-document.documentElement.clientWidth",
            ),
          ).toBe(0)
          const artifacts = process.env.QUALITYLAYER_DOCS_SHOTS
          if (artifacts)
            await Bun.write(
              `${artifacts}/quiet-plan-${width}-${theme}.png`,
              await page.screenshot(),
            )
          await page.click('button[aria-label="Ways to build"]')
          await page.waitFor("document.querySelector('[role=menu]')")
          expect(
            await page.evaluate<boolean>(`(() => {
            const items=[...document.querySelectorAll('[role=menu] [role=menuitem]')];
            const disabled=item=>item.getAttribute('aria-disabled')==='true'||item.hasAttribute('data-disabled');
            return items.length===3 && items.slice(0,2).every(item=>disabled(item)===${!waitingLead}&&item.querySelector('small')?.textContent.trim())
              && items[2].textContent.trim().startsWith('Another session or agent…') && !disabled(items[2]);
          })()`),
          ).toBe(true)
          await page.press("Escape")
          await page.waitFor("!document.querySelector('[role=menu]')")
          await openTerminalPlanAlternate(page, waitingLead)
          expect(
            (
              (await server.json(`/api/tasks/${encodeURIComponent(task.id)}`)).task as {
                gate: { decision: string }
              }
            ).gate.decision,
          ).toBe("pending")
          await page.press("Escape")
          await page.waitFor(
            "!document.querySelector('[role=dialog] [data-testid=implement-start]')",
          )
          expect(
            (
              (await server.json(`/api/tasks/${encodeURIComponent(task.id)}`)).task as {
                gate: { decision: string }
              }
            ).gate.decision,
          ).toBe("pending")
          await openTerminalPlanAlternate(page, await waitingTerminalLead())
          // A runnable native agent is present; choose the App explicitly rather than silently
          // skipping a missing or unavailable location and waiting for a picker that cannot appear.
          await chooseBuildLocation(page, "app")
          await page.waitFor(
            "document.querySelector('[role=dialog] [role=combobox][aria-label=\"Build: agent\"]')",
          )
          // In QualityLayer only the native agents run; any other agent takes the terminal prompt.
          await page.evaluate(
            "document.querySelector('[role=dialog] [role=combobox][aria-label=\"Build: agent\"]').focus()",
          )
          await page.press("ArrowDown")
          await page.waitFor(`document.querySelector(${JSON.stringify(LIVE_OPTION)})`)
          expect(
            await page.evaluate<boolean>(
              `![...document.querySelectorAll(${JSON.stringify(LIVE_OPTION)})].some(node=>node.textContent.trim()==='Another agent')`,
            ),
          ).toBe(true)
          await page.press("Escape")
          await page.waitFor(`!document.querySelector(${JSON.stringify(LIVE_OPTION)})`)
          await chooseBuildLocation(page, "terminal")
          await page.waitFor(
            "[...document.querySelectorAll('[role=dialog] .q-launch-prompt-inline button')].some(button=>button.textContent.trim()==='Approve and copy'&&!button.disabled)",
          )
          await page.click("[role=dialog] .q-launch-prompt-inline button")
          await page.waitFor("!document.querySelector('[data-testid=plan-review-actions]')")
          await page.waitFor("window.__shellStartRecorded===true")
          const after = (await server.json(`/api/tasks/${encodeURIComponent(task.id)}`)).task as {
            gate: { decision: string; by: string }
            answers: string
            type: string
          }
          expect(after.gate.decision).toBe("approved")
          expect(after.gate.by).toBe("cockpit")
          expect(after.answers).toBe("terminal")
          expect(after.type).toBe("feature")
          if (page.errors.length)
            console.info(
              "Shell HTTP failure witness",
              JSON.stringify({
                width,
                theme,
                errors: page.errorEvents.map((event) => ({
                  ...event,
                  url: event.url ? new URL(event.url).pathname : undefined,
                })),
                http: await page.evaluate("window.__shellHttpFailures"),
              }),
            )
          expect(page.errors).toEqual([])
        } finally {
          await browser?.close()
          await server?.kill()
          repo.cleanup()
        }
      },
    )
