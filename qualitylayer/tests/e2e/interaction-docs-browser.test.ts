import { expect, test } from "bun:test"
import { join } from "node:path"
import { flattenItems, type Item } from "../../src/core/items.ts"
import { artifactMenu } from "../helpers/artifactMenu.ts"
import { findChrome, launchChrome, type Page } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import {
  type PlanControlTask,
  planApprovalLabel,
  planControlsScript,
} from "../helpers/launch-options.ts"
import { leaveAtPlan, runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { layoutSettled } from "../helpers/settled.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { answerHereInstead, openReader } from "../release/person-actions.ts"

type Case = { repo: TmpRepo; server: Cockpit; id: string; slug: string }
const chrome = findChrome()
const artifacts = process.env.QUALITYLAYER_DOCS_SHOTS
const shot = async (page: Page, name: string) => {
  if (artifacts) await Bun.write(`${artifacts}/${name}.png`, await page.screenshot())
}
const click = (page: Page, selector: string) =>
  page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)

async function inspectCost(page: Page) {
  const direct = '[data-testid=task-header-actions] button[aria-label="Cost"]'
  const more = "[data-testid=task-more]"
  await page.waitFor(
    `document.querySelector(${JSON.stringify(direct)}) || document.querySelector(${JSON.stringify(more)})`,
  )
  const shown = await page.evaluate<boolean>(
    `Boolean(document.querySelector(${JSON.stringify(direct)})?.getClientRects().length)`,
  )
  expect(
    await page.evaluate<number>(`document.querySelectorAll(${JSON.stringify(direct)}).length`),
  ).toBe(shown ? 1 : 0)
  const opener = shown ? direct : more
  expect(
    await page.evaluate<boolean>(`(() => {
      const button = document.querySelector(${JSON.stringify(opener)});
      if (!button || button.disabled) return false;
      const box = button.getBoundingClientRect();
      return button.getAttribute('aria-label') === ${JSON.stringify(shown ? "Cost" : "More")}
        && Boolean(button.querySelector('svg')) && box.width >= 28 && box.height >= 28
        && box.left >= 0 && box.right <= innerWidth && button.scrollWidth <= button.clientWidth;
    })()`),
  ).toBe(true)
  expect(await page.evaluate<boolean>("document.querySelector('.ir-cost-dialog') === null")).toBe(
    true,
  )
  await page.click(opener)
  if (!shown) {
    await page.waitFor(
      "[...document.querySelectorAll('[role=menu] [role=menuitem]')].some(item=>item.textContent.trim()==='What it cost')",
    )
    expect(
      await page.evaluate<number>(
        "[...document.querySelectorAll('[role=menu] [role=menuitem]')].filter(item=>item.textContent.trim()==='What it cost').length",
      ),
    ).toBe(1)
    await page.evaluate(
      "[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(item=>item.textContent.trim()==='What it cost').click()",
    )
  }
  await page.waitFor("document.querySelector('.ir-cost-dialog [data-testid=cost-panel]')")
  expect(
    await page.evaluate<boolean>(`(() => {
      const dialog = document.querySelector('.ir-cost-dialog');
      const title = document.getElementById(dialog.getAttribute('aria-labelledby'));
      const box = dialog.getBoundingClientRect();
      return dialog.getAttribute('role') === 'dialog' && title?.textContent.trim() === 'What it cost'
        && box.width > 0 && box.height > 0 && box.left >= -1 && box.right <= innerWidth + 1
        && box.top >= -1 && box.bottom <= innerHeight + 1;
    })()`),
  ).toBe(true)
  await page.press("Escape")
  await page.waitFor(
    `!document.querySelector('.ir-cost-dialog') && document.activeElement === document.querySelector(${JSON.stringify(opener)})`,
  )
}

async function askPlanChoices(repo: TmpRepo, batch: string) {
  expect(
    (
      await repo.run([
        "question",
        "ask",
        "--batch",
        JSON.stringify({
          id: batch,
          questions: [1, 2].map((number) => ({
            id: `${batch}-q${number}`,
            question: `Which output channel should decision ${number} use?`,
            choices: [{ label: "Use standard output" }, { label: "Write a JSON file" }],
            recommended: 0,
            points: [1],
            late: true,
          })),
        }),
      ])
    ).json.ok,
  ).toBe(true)
}
/**
 * A case builds a repository, task and App of its own and ends them itself, so the cases share
 * nothing and run side by side; the body gets them as `repo`, `server`, `id` and `slug`.
 */
const inCase = (body: (task: Case) => Promise<void>) => async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  let server: Cockpit | undefined
  try {
    repo.env.QUALITYLAYER_HOME = join(repo.home, ".qualitylayer")
    const trace = await runAgent(repo, "add a --version flag", {
      answers: "app",
      gate: leaveAtPlan,
    })
    const slug = trace.taskSlug
    expect(
      (
        await repo.run([
          "artifact",
          "new",
          "message",
          "--task",
          slug,
          "--purpose",
          "A message with a task link",
        ])
      ).json.ok,
    ).toBe(true)
    server = await startCockpit(repo)
    const id =
      ((await server.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
        (t) => t.slug === slug,
      )?.id ?? ""
    expect(id).not.toBe("")
    await body({ repo, server, id, slug })
  } finally {
    await server?.kill()
    repo.cleanup()
  }
}

for (const width of [1280, 1024])
  for (const theme of ["light", "dark"])
    test.concurrent(
      `docs at ${width}px ${theme}: reading, files and artifact presets`,
      inCase(async ({ repo, server, id, slug }) => {
        expect(chrome).not.toBeNull()
        const browser = await launchChrome(chrome as string, { window: { width, height: 900 } })
        try {
          const page = await browser.open(
            `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/01-plan.md/summary`,
          )
          const planTask = (await server.json(`/api/tasks/${encodeURIComponent(id)}`))
            .task as PlanControlTask
          await page.waitFor(
            `(${planControlsScript(planTask, true)}) && document.querySelector('[data-testid=doc-reader]')`,
          )
          await openReader(page, "01-plan.md")
          if (
            !(await page.evaluate<boolean>(
              "document.querySelector('[data-testid=right-sidebar]')?.getBoundingClientRect().width>0&&!document.querySelector('[data-testid=right-sidebar]')?.inert",
            ))
          )
            await page.press("]")
          await page.click("#rs-tab-files")
          await page.waitFor(
            "document.querySelector('[data-testid=selected-file-path] [aria-label=\"Copy path\"]')?.getBoundingClientRect().width>0",
          )
          await page.waitFor("document.querySelector('[data-testid=\"document-workspace\"]')")
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('[data-testid=step-count],[data-testid=added-badge]').length",
            ),
          ).toBe(0)
          expect(
            await page.evaluate<number>(
              "document.querySelector('[data-testid=task-head]').querySelectorAll('[data-testid=archive-button],[data-testid=delete-button]').length",
            ),
          ).toBe(0)
          expect(
            await page.evaluate<boolean>(
              "document.querySelector('[data-testid=task-head] [data-testid=doc-file-chip]') === null",
            ),
          ).toBe(true)
          await page.evaluate(
            `document.documentElement.dataset.theme=${JSON.stringify(theme)}; document.documentElement.classList.toggle('dark',${theme === "dark"})`,
          )
          await inspectCost(page)
          await Bun.sleep(300)
          if (
            !(await page.evaluate<boolean>(
              "document.querySelector('[data-testid=right-sidebar]')?.getBoundingClientRect().width>0&&!document.querySelector('[data-testid=right-sidebar]')?.inert",
            ))
          )
            await page.click("[data-testid='sidebar-button']")
          await page.click("#rs-tab-files")
          const nativeActions = await page.evaluate<{
            labels: string[]
            short: boolean
            fullPath: string
          }>(`(() => {
          const row=document.querySelector('[data-testid=selected-file-path]');
          const actions=[...row.querySelectorAll('.ir-doc-actions button')];
          return {labels:actions.map(button=>button.getAttribute('aria-label')),short:actions.every(button=>button.getBoundingClientRect().height<35),fullPath:row.querySelector('[data-testid=document-row]').title};
        })()`)
          expect(nativeActions.labels).toEqual([
            "Copy path",
            "Open file",
            process.platform === "darwin"
              ? "Show in Finder"
              : process.platform === "win32"
                ? "Show in File Explorer"
                : "Show in folder",
          ])
          expect(nativeActions.short).toBe(true)
          expect(nativeActions.fullPath).toBe(join(taskFolder(repo.repo, slug), "01-plan.md"))
          await page.click('[data-testid=selected-file-path] [aria-label="Copy path"]')
          await page.press("Tab")
          expect(
            await page.evaluate<string>("document.activeElement.getAttribute('aria-label')"),
          ).toBe("Open file")
          expect(await page.evaluate<number>("innerWidth")).toBe(width)
          await shot(page, `3a-${width}-${theme}`)
          await page.waitFor(
            "document.querySelector('[data-testid=document-workspace] [data-testid=doc-reader], [data-testid=document-workspace] [data-testid=step-page]')",
          )
          // The Plan is drawn once beside the open comments, and no "Checked by agents" line stands over
          // it: 13.0 retired that line from every step page (the Plan's reviews are its Reviews part).
          expect(
            await page.evaluate<number[]>(
              "['[data-testid=doc-reader]','[data-testid=\"check-line\"]'].map(selector=>document.querySelectorAll(selector).length)",
            ),
          ).toEqual([1, 0])
          await shot(page, `11a-${width}-${theme}`)
          await click(page, "#rs-tab-files")
          await page.waitFor("document.querySelector('[data-testid=\"files-tab\"]')")
          await shot(page, `11b-${width}-${theme}`)
          expect(
            await page.evaluate<string>(
              "document.querySelector('[data-testid=\"files-tab\"]').textContent",
            ),
          ).not.toContain("for the agent")
          await click(page, "#rs-tab-files")
          await page.waitFor("document.querySelector('[data-testid=\"artifact-row\"]')")
          await shot(page, `11c-${width}-${theme}`)
          await click(page, "[data-testid='artifact-row']")
          await page.waitFor("document.querySelector('[data-testid=\"artifact-page-frame\"]')")
          await page.waitFor(
            "document.querySelector('[data-testid=\"artifact-page-frame\"]').getBoundingClientRect().width > 0",
          )
          expect(
            await page.evaluate<boolean>(
              `(() => {
              const canvas = document.querySelector('[data-testid=artifact-canvas]');
              const token = document.createElement('i');
              token.style.cssText = 'position:absolute;width:0;height:0;background-color:var(--ql-bg-sunken)';
              canvas.append(token);
              const expected = getComputedStyle(token).backgroundColor;
              token.remove();
              const actual = getComputedStyle(canvas);
              return actual.backgroundColor === expected && actual.backgroundImage.includes('radial-gradient');
            })()`,
            ),
          ).toBe(true)
          // The bar measures its room after the page frame draws and again after a view change: a
          // view control is either in the bar or folded into "More view options", and the helper
          // picks by what is there, so it is asked once the bar has stopped moving.
          await layoutSettled(page)
          await artifactMenu(page, "View", "Phone")
          await layoutSettled(page)
          await artifactMenu(page, "View", "Dark")
          expect(
            await page.evaluate<string>(
              "document.querySelector('[data-testid=\"artifact-page-frame\"]').style.width",
            ),
          ).toBe("390px")
          await shot(page, `11d-${width}-${theme}`)
          // The artifact opens under the shell's own header: no full-size mode.
          await page.waitFor("document.querySelector('.ir-artifact-workspace')")
          expect(
            await page.evaluate<boolean>("!document.querySelector('[aria-label*=\"ull size\"]')"),
          ).toBe(true)
          expect(
            await page.evaluate<number>(
              "document.querySelector('[data-testid=artifact-page]').querySelectorAll('[data-testid=step-count],[data-testid=added-badge]').length",
            ),
          ).toBe(0)
          await shot(page, `11d-full-${width}-${theme}`)
          expect(
            await page.evaluate<number>(
              "document.documentElement.scrollWidth-document.documentElement.clientWidth",
            ),
          ).toBeLessThanOrEqual(0)
          expect(page.errors).toEqual([])
        } finally {
          await browser.close()
        }
      }),
      120000,
    )

test.concurrent(
  "Plan question keyboard answers reach the CLI without approving the gate",
  inCase(async ({ repo, server, id, slug }) => {
    await askPlanChoices(repo, "keyboard-plan")
    const browser = await launchChrome(chrome as string, { window: { width: 1280, height: 900 } })
    try {
      const page = await browser.open(
        `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
      )
      await answerHereInstead(page)
      await page.waitFor(
        "document.querySelector('[data-testid=batch-question]')?.dataset.questionId==='keyboard-plan-q1'",
      )
      await page.evaluate("document.activeElement.blur();document.body.focus();true")
      await page.press("ArrowDown")
      // The keyboard lands on the recommended row, a real control; the card itself takes no focus.
      await page.waitFor(
        "document.activeElement?.closest('[data-testid=question-batch]') && document.activeElement.matches('[data-recommended=true]')",
      )
      await page.press("ArrowDown")
      await page.waitFor(
        "document.querySelector('[data-testid=batch-question]')?.dataset.questionId==='keyboard-plan-q2'",
      )
      await page.press("Enter")
      await page.waitFor(
        `fetch('/api/tasks/${encodeURIComponent(id)}/interaction').then(r=>r.json()).then(r=>!r.interaction.turn.questions.some(q=>q.id==='keyboard-plan-q2'))`,
      )
      const picked = await repo.run(["question", "poll", "--task", slug])
      expect(picked.json.answered_meanwhile).toMatchObject([
        { id: "keyboard-plan-q2", choice: "Use standard output" },
      ])
      expect((await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task).toMatchObject({
        gate: { decision: "pending" },
      })
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
    }
  }),
  120000,
)

test.concurrent(
  "thread routes reject traversal, unknown threads and archived writes",
  inCase(async ({ server, id }) => {
    const route = `/api/tasks/${encodeURIComponent(id)}/interaction/docs`
    expect(
      (
        await server.api(`${route}/thread`, {
          method: "POST",
          body: JSON.stringify({ doc: "../../private.md", quote: "", remark: "escape" }),
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await server.api(`${route}/resolve`, {
          method: "POST",
          body: JSON.stringify({ thread: "unknown" }),
        })
      ).status,
    ).toBe(400)
    await server.api(`/api/tasks/${encodeURIComponent(id)}/archive`, {
      method: "PUT",
      body: JSON.stringify({ archived: true }),
    })
    expect(
      (
        await server.api(`${route}/thread`, {
          method: "POST",
          body: JSON.stringify({ doc: "01-plan.md", quote: "", remark: "archived" }),
        })
      ).status,
    ).toBe(400)
  }),
)

test(
  "a real Plan answer updates attention before saving, reaches the CLI, and Undo is a correction",
  inCase(async ({ repo, server, id, slug }) => {
    await askPlanChoices(repo, "optimistic-plan")
    const browser = await launchChrome(chrome as string, { window: { width: 1280, height: 900 } })
    try {
      const page = await browser.open(
        `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
      )
      await answerHereInstead(page)
      await page.waitFor(
        "document.querySelector('[data-testid=batch-question]')?.dataset.questionId==='optimistic-plan-q1'",
      )
      // The pill counts the open questions once the turn has rendered; wait for it, don't race it.
      await page.waitFor("document.querySelector('.ir-turn-pill')?.textContent==='Your turn · 2'")
      await page.evaluate(`(() => {
        const original = window.fetch
        window.fetch = (input, init) => {
          if (!String(input).includes('/interaction/turn/answer') || init?.method !== 'POST')
            return original(input, init)
          return new Promise((resolve, reject) => {
            window.__qlDocsSave = () => {
              window.fetch = async (url, options) => {
                if (!String(url).includes('/interaction/turn/undo') || options?.method !== 'POST')
                  return original(url, options)
                window.fetch = original
                // The click's own request, held until the answer's time is set to now: a slow runner
                // cannot miss the five seconds, which tests/core/interaction-turn-batch.test.ts covers.
                const answerAt = await new Promise(send => { window.__qlSendUndo = send })
                const response = await original(url, {
                  ...options,
                  body: JSON.stringify({ ...JSON.parse(options.body), answerAt }),
                })
                window.__qlUndoStatus = response.status
                return response
              }
              return original(input, init).then(resolve, reject)
            }
          })
        }
      })()`)
      await page.click('[data-testid="batch-choice"]')
      await page.waitFor(
        "window.__qlDocsSave && document.querySelector('.ir-turn-pill')?.textContent==='Your turn · 1'",
      )
      // The toast stays until the click, however slow the machine: only its own 5 s timer is held.
      await page.evaluate(`(() => {
        const timer = window.setTimeout
        window.setTimeout = (run, ms, ...rest) =>
          timer(run, ms > 4000 && ms <= 5000 ? 120000 : ms, ...rest)
        window.__qlDocsSave()
      })()`)
      const readyUndo = async () => {
        await page.waitFor(`(() => {
          const toasts = document.querySelectorAll('[data-sonner-toast][data-mounted=true][data-visible=true][data-front=true]:not([data-removed=true])')
          const toast = [...toasts].find(t => t.querySelector('[data-title]')?.textContent === 'Answer sent')
          const undo = toast && [...toast.querySelectorAll('button')].find(b => b.textContent === 'Undo')
          if (!undo || toast.getAnimations().some(a => a.playState === 'running')) return false
          const rect = undo.getBoundingClientRect()
          if (!undo.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) return false
          undo.dataset.nativeDocsUndo = 'true'
          // page.click moves the native pointer before pressing. Record that
          // hover on the press itself instead of positioning the mouse twice.
          undo.addEventListener('pointerdown', event => {
            window.__undoExpanded = event.isTrusted && toast.dataset.expanded === 'true'
          }, {once: true})
          return true
        })()`)
      }
      await readyUndo()
      await page.click('[data-native-docs-undo="true"]')
      expect(await page.evaluate("window.__undoExpanded")).toBe(true)
      await page.waitFor("window.__qlSendUndo")
      const [kept] = await Array.fromAsync(
        new Bun.Glob("projects/*/tasks/*/questions.json").scan({
          cwd: join(repo.home, ".qualitylayer"),
        }),
      )
      const file = join(repo.home, ".qualitylayer", kept as string)
      const at = Date.now()
      const answers = (await Bun.file(file).json()) as { id: string }[]
      await Bun.write(
        file,
        JSON.stringify(answers.map((a) => (a.id === "optimistic-plan-q1" ? { ...a, at } : a))),
      )
      await page.evaluate(`window.__qlSendUndo(${at})`)
      await page.waitFor("window.__qlUndoStatus !== undefined")
      expect(await page.evaluate("window.__qlUndoStatus")).toBe(200)
      await page.waitFor(
        `fetch('/api/tasks/${encodeURIComponent(id)}/interaction').then(r=>r.json()).then(r=>r.interaction.turn.questions.some(q=>q.id==='optimistic-plan-q1'))`,
      )
      await page.waitFor("document.querySelector('.ir-turn-pill')?.textContent==='Your turn · 2'")
      await answerHereInstead(page)
      await page.waitFor(
        "document.querySelector('[data-testid=batch-question]')?.dataset.questionId==='optimistic-plan-q1'",
      )
      await page.evaluate(
        `(() => {const original=window.fetch;window.fetch=(input,init)=>String(input).includes('/interaction/turn/answer')&&init?.method==='POST'?(window.fetch=original,Promise.resolve(new Response(JSON.stringify({ok:false,error:{code:'test',message:'Test rejection'}}),{status:409,headers:{'content-type':'application/json'}}))):original(input,init)})()`,
      )
      await page.click('[data-testid="batch-choice"]')
      await page.waitFor(
        "document.querySelector('[data-testid=question-batch] [role=alert]')?.textContent.includes('Test rejection')",
      )
      expect(
        await page.evaluate<string>("document.querySelector('.ir-turn-pill').textContent"),
      ).toBe("Your turn · 2")
      await page.click('[data-testid="batch-choice"]')
      await page.waitFor(
        `fetch('/api/tasks/${encodeURIComponent(id)}/interaction').then(r=>r.json()).then(r=>!r.interaction.turn.questions.some(q=>q.id==='optimistic-plan-q1'))`,
      )
      expect(
        (await repo.run(["question", "poll", "--task", slug])).json.answered_meanwhile,
      ).toMatchObject([{ id: "optimistic-plan-q1", choice: "Use standard output" }])
      expect((await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task).toMatchObject({
        gate: { decision: "pending" },
      })
      await shot(page, "3a-plan-answer-1280-light")
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
    }
  }),
  120000,
)

test.concurrent(
  "revised proposed criteria stay readable with earlier agreements and feedback reaches the CLI",
  inCase(async ({ repo, server, id, slug }) => {
    const file = join(taskFolder(repo.repo, slug), "01-plan.md")
    const original = await Bun.file(file).text()
    const two = original.replace(
      "### 2. An unknown flag still fails.\n\nAn unknown flag keeps its exit code.",
      "### 2. The help names the flag.\n\nThe command's help explains the version flag.",
    )
    await Bun.write(file, two)
    const read = async () =>
      (
        (await server.json(`/api/tasks/${encodeURIComponent(id)}/interaction`)).interaction as {
          turn: { items: Item[] }
        }
      ).turn
    const points = flattenItems((await read()).items).filter(
      (item) => item.kind === "done" && !item.children,
    )
    expect(points).toHaveLength(2)
    for (const point of points)
      expect(
        (
          await server.api(`/api/tasks/${encodeURIComponent(id)}/interaction/turn/item`, {
            method: "POST",
            body: JSON.stringify({
              item: point.id,
              answer: { kind: "agree", at: Date.now() },
              seen: point.digest,
            }),
          })
        ).status,
      ).toBe(200)
    await repo.run(["question", "poll", "--task", slug])
    await Bun.write(
      file,
      two.replace("The binary prints its version.", "The binary prints its semantic version."),
    )
    const latest = flattenItems((await read()).items).filter(
      (item) => item.kind === "done" && !item.children,
    )
    expect(latest.filter((item) => item.changedFrom)).toHaveLength(1)
    expect(latest.find((item) => item.what.includes("help"))?.answer?.kind).toBe("agree")
    expect(latest.every((item) => item.uncounted && !item.blocking)).toBe(true)
    const browser = await launchChrome(chrome as string, { window: { width: 1280, height: 900 } })
    try {
      const page = await browser.open(
        `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
      )
      await page.waitFor(
        "document.querySelector('[data-testid=step-page] [data-section=\"Done means\"]')?.textContent.includes('The binary prints its semantic version')",
      )
      // The Plan draws Done means as rows on its step page: the revised point in place beside the
      // earlier agreement.
      expect(
        await page.evaluate<string>(
          "document.querySelector('[data-testid=step-page] [data-section=\"Done means\"]').textContent",
        ),
      ).toContain("The help names the flag")
      expect(
        await page.evaluate<number>(
          "document.querySelectorAll('[data-testid=done-means-skim], .ir-was-now').length",
        ),
      ).toBe(0)
      await page.evaluate(
        `location.hash=${JSON.stringify(`#/task/${encodeURIComponent(id)}/01-plan.md`)}`,
      )
      await page.waitFor("document.querySelector('[data-testid=plan-review-actions]')")
      // The Plan header's Give feedback is gone; a free remark reaches the agent with the changes decision
      // as the App's route sends it (marks typed in QuickAsk go straight into the session instead).
      await server.api(`/api/tasks/${encodeURIComponent(id)}/comments`, {
        method: "PUT",
        body: JSON.stringify({
          doc: "01-plan.md",
          comments: [{ quote: "", remark: "Include the beta suffix in the version" }],
        }),
      })
      await server.api(`/api/tasks/${encodeURIComponent(id)}/gate`, {
        method: "POST",
        body: JSON.stringify({ decision: "changes" }),
      })
      await page.waitFor(
        `fetch('/api/tasks/${encodeURIComponent(id)}').then(r=>r.json()).then(r=>r.task.gate.decision==='changes')`,
      )
      const received = await repo.run(["comments", "take", "--task", slug])
      expect(received.json).toMatchObject({ ok: true })
      expect(received.stdout).toContain("Include the beta suffix in the version")
      expect(
        flattenItems((await read()).items).find((item) => item.what.includes("help"))?.answer?.kind,
      ).toBe("agree")
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
    }
  }),
  120000,
)

test.concurrent(
  "settling the Plan unlocks approval and the real gate wait receives it",
  inCase(async ({ repo, server, id, slug }) => {
    const snapshot = (await server.json(`/api/tasks/${encodeURIComponent(id)}/interaction`))
      .interaction as { turn: { items: Item[] } }
    for (const item of flattenItems(snapshot.turn.items).filter(
      (item) =>
        item.step === "plan" &&
        !item.children &&
        !item.uncounted &&
        item.state === "open" &&
        item.answers.options.length > 0,
    )) {
      const kind = item.answers.options[0]
      if (!kind) throw new Error(`No action on ${item.id}`)
      expect(
        (
          await server.api(`/api/tasks/${encodeURIComponent(id)}/interaction/turn/item`, {
            method: "POST",
            body: JSON.stringify({
              item: item.id,
              answer: { kind, at: Date.now() },
              seen: item.digest,
            }),
          })
        ).status,
      ).toBe(200)
    }
    await repo.run(["question", "poll", "--task", slug])
    const browser = await launchChrome(chrome as string, { window: { width: 1280, height: 900 } })
    try {
      const page = await browser.open(
        `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
      )
      const planTask = (await server.json(`/api/tasks/${encodeURIComponent(id)}`))
        .task as PlanControlTask
      await page.waitFor(planControlsScript(planTask, true))
      await shot(page, "11a-settled-plan-1280-light")
      await page.evaluate(
        `[...document.querySelectorAll('[data-testid=plan-review-actions] button')].find(button=>button.textContent.trim()===${JSON.stringify(planApprovalLabel(planTask))}).focus()`,
      )
      await page.press("Enter")
      await page.waitFor("document.querySelector('[data-testid=implement-start]')")
      expect(
        (
          (await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task as {
            gate: { decision: string }
          }
        ).gate.decision,
      ).toBe("pending")
      // The App applies a terminal build's approval atomically as it records the start, moving the
      // task into implement so `next` sees the approved build state.
      await page.click('[data-testid=implement-start] label:has(input[value="terminal"])')
      // Outside the App the prompt box's one button ("Approve and copy") approves, copies and records.
      await page.click("[data-testid=implement-start] .q-launch-prompt-inline button")
      await page.waitFor(
        `fetch('/api/tasks/${encodeURIComponent(id)}').then(r=>r.json()).then(r=>r.task.gate.decision === 'approved')`,
      )
      const next = await repo.run(["next", "--task", slug])
      expect(next.json).toMatchObject({ ok: true, stage: "implement" })
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
    }
  }),
  120000,
)
