import { afterEach, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { flattenItems, type Item } from "../../src/core/items.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import {
  type PlanControlTask,
  planApprovalLabel,
  planControlsScript,
} from "../helpers/launch-options.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo | null = null
let server: Cockpit | null = null
afterEach(async () => {
  await server?.kill()
  repo?.cleanup()
})
const chrome = findChrome()
test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "the complete Plan reads in place and accepts a passage comment without duplicate document controls",
  async () => {
    await ensureBuilt()
    repo = await tmpRepo()
    const trace = await runAgent(repo, "add a --version flag", {
      gate: leaveAtPlan,
      answers: "app",
    })
    server = await startCockpit(repo)
    const id = ((await server.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
      (t) => t.slug === trace.taskSlug,
    )?.id
    expect(id).toBeTruthy()
    const route = `/api/tasks/${encodeURIComponent(id ?? "")}`
    const interaction = (await server.json(`${route}/interaction`)).interaction as {
      turn: { items: Item[] }
    }
    for (const item of flattenItems(interaction.turn.items).filter(
      (i) =>
        i.step === "plan" &&
        !i.children &&
        !i.uncounted &&
        i.state === "open" &&
        i.answers.options.length > 0,
    )) {
      const kind = item.answers.options[0]
      if (!kind) throw new Error(`No answer for ${item.id}`)
      expect(
        (
          await server.api(`${route}/interaction/turn/item`, {
            method: "POST",
            body: JSON.stringify({
              item: item.id,
              seen: item.digest,
              answer: { kind, at: Date.now() },
            }),
          })
        ).status,
      ).toBe(200)
    }
    await repo.run(["question", "poll", "--task", trace.taskSlug])
    const browser = await launchChrome(chrome as string, { window: { width: 1360, height: 700 } })
    try {
      const page = await browser.open(
        `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id ?? "")}/01-plan.md/summary`,
      )
      await page.waitFor(
        "document.querySelector('[data-testid=\"document-workspace\"]')?.dataset.fullSize === 'false' && (document.querySelector('[data-testid=step-page]') || document.querySelector('[data-testid=doc-reader]'))",
      )
      await page.waitFor(
        "document.querySelector('[data-testid=\"step-page\"]') || document.querySelector('[data-testid=\"doc-reader\"]')",
      )
      const planTask = (await server.json(route)).task as PlanControlTask
      await page.waitFor(planControlsScript(planTask, true))
      expect(
        await page.evaluate<number>(
          `[...document.querySelectorAll('[data-testid=plan-review-actions] button')].filter(b => b.textContent.trim() === ${JSON.stringify(planApprovalLabel(planTask))} && !b.closest('[hidden]')).length`,
        ),
      ).toBe(1)
      expect(
        await page.evaluate<boolean>(
          `['[data-testid="task-head"]', '[data-testid="task-gate-row"]', '[data-testid="document-workspace"]'].some(scope => document.querySelector(scope)?.querySelector('[aria-label="Document full size · F"], [data-testid="doc-file-chip"]'))`,
        ),
      ).toBe(false)
      const nav = await page.evaluate<string>(
        "document.querySelector('[data-testid=shell]').dataset.nav",
      )
      const evidence = process.env.QUALITYLAYER_PLAN_COPY_EVIDENCE
      if (evidence) await mkdir(evidence, { recursive: true })
      await page.evaluate(
        "Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })",
      )
      for (const theme of ["light", "dark"]) {
        await page.evaluate(
          `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
        )
        if (evidence)
          await Bun.write(join(evidence, `plan-copy-start-${theme}.png`), await page.screenshot())
        await page.click('[data-testid="copy-menu"]')
        await page.waitFor("document.querySelector('[data-testid=copy-markdown]')")
        await page.waitFor(
          "[...document.querySelectorAll('[role=menu]')].every(menu => getComputedStyle(menu).opacity === '1' && menu.getAnimations().every(animation => animation.playState === 'finished'))",
        )
        expect(
          await page.evaluate<string>(
            "document.querySelector('[data-testid=copy-markdown]').textContent",
          ),
        ).toContain("names only; plan export writes picture files")
        if (evidence)
          await Bun.write(join(evidence, `plan-copy-menu-${theme}.png`), await page.screenshot())
        await page.click('[data-testid="copy-markdown"]')
        await page.waitFor("document.querySelector('[aria-label=\"Text to copy\"]')")
        await page.waitFor(
          "(() => { const dialog = document.querySelector('[data-slot=dialog-content]'); return dialog && getComputedStyle(dialog).opacity === '1' && dialog.getAnimations().every(animation => animation.playState === 'finished') && !document.querySelector('[data-testid=copy-markdown]') })()",
        )
        const exported = await page.evaluate<string>(
          "document.querySelector('[aria-label=\"Text to copy\"]').value",
        )
        expect(exported).not.toContain("**Project checks:**")
        expect(exported).toContain("## Summary")
        expect(
          await page.evaluate<boolean>(
            "(() => { const field = document.querySelector('[aria-label=\"Text to copy\"]'); return document.activeElement === field && field.readOnly && field.selectionStart === 0 && field.selectionEnd === field.value.length })()",
          ),
        ).toBe(true)
        expect(
          await page.evaluate<boolean>(
            "(() => { const rect = document.querySelector('[data-slot=dialog-content]').getBoundingClientRect(); return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight })()",
          ),
        ).toBe(true)
        if (evidence)
          await Bun.write(
            join(evidence, `plan-copy-fallback-${theme}.png`),
            await page.screenshot(),
          )
        await page.press("Escape")
        await page.click('[data-testid="copy-menu"]')
        await page.waitFor("document.querySelector('[data-testid=copy-for-agent]')")
        await page.click('[data-testid="copy-for-agent"]')
        await page.waitFor(
          "(() => { const dialog = document.querySelector('[data-slot=dialog-content]'); return dialog && getComputedStyle(dialog).opacity === '1' && dialog.getAnimations().every(animation => animation.playState === 'finished') && document.querySelector('[aria-label=\"Text to copy\"]') && !document.querySelector('[data-testid=copy-for-agent]') })()",
        )
        const forAgent = await page.evaluate<string>(
          "document.querySelector('[aria-label=\"Text to copy\"]').value",
        )
        expect(forAgent).toContain("**Project checks:**")
        expect(forAgent).toContain("## Summary")
        expect(forAgent).toContain("# For agents: Plan (agents/01-plan.md)")
        expect(
          await page.evaluate<boolean>(
            "(() => { const field = document.querySelector('[aria-label=\"Text to copy\"]'); return document.activeElement === field && field.readOnly && field.selectionStart === 0 && field.selectionEnd === field.value.length })()",
          ),
        ).toBe(true)
        expect(
          await page.evaluate<boolean>(
            "(() => { const rect = document.querySelector('[data-slot=dialog-content]').getBoundingClientRect(); return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight })()",
          ),
        ).toBe(true)
        if (evidence)
          await Bun.write(
            join(evidence, `plan-copy-agent-fallback-${theme}.png`),
            await page.screenshot(),
          )
        await page.press("Escape")
      }
      // Native reader navigation ends the deep link's initial resize-following scroll.
      await page.press("Home")
      const scrollable = await page.evaluate<boolean>(
        `(() => { const root = document.querySelector('[data-testid="task-scroll"]'); root.scrollTop = root.scrollHeight; return root.clientHeight > 0 && root.scrollTop > 0 })()`,
      )
      expect(scrollable).toBe(true)
      await page.evaluate("document.querySelector('[data-testid=task-scroll]').scrollTop=0")
      await page.viewport(1320, 700)
      await page.evaluate(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      )
      expect(
        await page.evaluate<number>(
          "document.querySelector('[data-testid=task-scroll]').scrollTop",
        ),
      ).toBe(0)
      const passage = await page.evaluate<string>(`(() => {
        const paragraphs = [...document.querySelectorAll('[data-testid="document-workspace"] [data-testid="doc-reader"] [data-testid="block"][data-comment-source] p, [data-testid="document-workspace"] [data-testid="step-page"] p')];
        const paragraph = paragraphs.find(el => el.textContent.trim().length > 35 && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0 && !el.closest('[inert],[hidden]'));
        if (!paragraph) throw new Error('No visible commentable Plan passage');
        paragraph.setAttribute('data-plan-comment-passage', 'true');
        return paragraph.textContent.trim();
      })()`)
      expect(passage.length).toBeGreaterThan(3)
      await page.selectText('[data-plan-comment-passage="true"]')
      await page.waitFor("document.querySelector('[data-testid=quick-ask] textarea')")
      expect(
        await page.evaluate<string>(
          "document.querySelector('[data-testid=quick-ask] .qa-head q').textContent",
        ),
      ).toContain(passage.slice(0, 40))
      await page.type(
        "[data-testid=quick-ask] textarea",
        "Why does this approach keep each call?",
        { replace: true },
      )
      expect(
        await page.evaluate<string>(
          "document.querySelector('[data-testid=quick-ask] textarea').value",
        ),
      ).toBe("Why does this approach keep each call?")
      expect(
        await page.evaluate<string>("document.querySelector('[data-testid=shell]').dataset.nav"),
      ).toBe(nav)
      await page.evaluate(
        `window.location.hash = '#/task/${encodeURIComponent(id ?? "")}/01-plan.md/problem'`,
      )
      await page.waitFor(
        "document.querySelector('[data-testid=\"document-workspace\"]')?.dataset.fullSize === 'false' && (document.querySelector('[data-testid=\"step-page\"]') || document.querySelector('[data-testid=\"doc-reader\"]'))?.textContent.includes('Problem')",
      )
      expect(
        await page.evaluate<string>(
          "(document.querySelector('[data-testid=\"step-page\"]') || document.querySelector('[data-testid=\"doc-reader\"]')).textContent",
        ),
      ).toContain("Done means")
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
    }
  },
)
