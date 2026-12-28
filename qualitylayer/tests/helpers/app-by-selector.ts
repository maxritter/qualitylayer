// What a person does in the App, for the browser tests that drive it by selectors: puts the build choice
// away, goes to a question, opens a step or a document.

import { folderDoc } from "../../src/core/docs/names.ts"
import type { Page } from "./chrome.ts"

/**
 * A task whose approved Plan waits for its build opens a "Choose how to implement" dialog once per
 * page open, over every step page; "Choose later" puts it away, leaving the Plan page's start card.
 */
export async function declineImplementChoice(page: Page) {
  if (!(await page.evaluate<boolean>("!!document.querySelector('.q-build-launch-dialog')"))) return
  await page.evaluate(
    "(() => { const dialog = document.querySelector('.q-build-launch-dialog'); [...dialog.querySelectorAll('button')].find(button => button.textContent.trim() === 'Cancel')?.click(); return true })()",
  )
  await page.waitFor("!document.querySelector('.q-build-launch-dialog')")
}

export async function jumpToTurn(page: Page) {
  await page.click("[data-testid=task-ask-action]")
  // jumpToItem focuses on the next frame; let that finish before choosing another question.
  await page.evaluate(
    "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))",
  )
}

/** The questions stand on the page, whoever asked them. */
export async function waitForQuestion(page: Page) {
  await page.waitFor(
    "document.querySelector('[data-testid=question-batch], [data-testid=focus-card]')",
  )
}

export async function selectBatchQuestion(page: Page, id: string) {
  await waitForQuestion(page)
  await page.waitFor("document.querySelector('[data-testid=\"question-batch\"]')")
  if (
    !(await page.evaluate<boolean>(
      "document.querySelector('[data-testid=question-batch]').getBoundingClientRect().width > 0",
    ))
  )
    await jumpToTurn(page)
  const active = `document.querySelector('[data-testid=batch-question]')?.dataset.questionId === ${JSON.stringify(id)}`
  const selector = `button[data-item-id=${JSON.stringify(`question:${id}`)}]`
  await page.waitFor(`${active} || document.querySelector(${JSON.stringify(selector)})`)
  for (let attempt = 0; attempt < 30 && !(await page.evaluate<boolean>(active)); attempt++) {
    const move = await page.evaluate<{ key: string; from: string }>(`(() => {
      const jumps = [...document.querySelectorAll('[data-testid=question-batch] button[data-item-id^="question:"]')];
      const wanted = jumps.indexOf(document.querySelector(${JSON.stringify(selector)}));
      const current = [...document.querySelectorAll('[data-testid=batch-strip-item][data-state=open]')].findIndex(button => button.getAttribute('aria-current') === 'true');
      // The current question is absent from jump markers; equality means the target follows it.
      return {key: wanted >= current ? 'ArrowDown' : 'ArrowUp', from: document.querySelector('[data-testid=batch-question]').dataset.questionId};
    })()`)
    await page.click("[data-testid=batch-question] h3")
    await page.press(move.key)
    await page.waitFor(
      `(() => { const id = document.querySelector('[data-testid=batch-question]')?.dataset.questionId; return id !== undefined && id !== ${JSON.stringify(move.from)}; })()`,
      5000,
    )
  }
  await page.waitFor(active)
}

export async function reloadPage(page: Page) {
  await page.evaluate("window.__personReload = true; location.reload()")
  await page.waitFor("window.__personReload !== true && document.readyState === 'complete'")
}

async function openStep(page: Page, step: string) {
  await page.evaluate(
    "document.querySelector('[data-testid=\"task-scroll\"]')?.scrollTo({top:0, behavior:'instant'})",
  )
  const tab = `[data-testid=task-steps] nav .tb-step[data-step=${step}]`
  await page.waitFor(`document.querySelector(${JSON.stringify(tab)})`)
  await page.click(tab)
}

export async function openPlan(page: Page) {
  await openStep(page, "plan")
  await openReader(page, folderDoc("plan"))
}

/** Open the human document through Files while Your turn owns the stage. */
export async function openReader(page: Page, name: string) {
  const reader = `decodeURIComponent(location.hash).endsWith('/'+${JSON.stringify(name)}) && !document.querySelector('[role="dialog"], [role="menu"]') && [...document.querySelectorAll('[data-testid="document-workspace"] [data-testid="doc-reader"], [data-testid="document-workspace"] [data-testid="step-page"]')].some(el=>el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0 && getComputedStyle(el).visibility==='visible' && !el.closest('[inert],[hidden]') && (!el.closest('.ir-stage-reader') || el.closest('.ir-stage-reader').getBoundingClientRect().height>0))`
  if (await page.evaluate<boolean>(reader)) return
  const visible = `(el) => el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0 && getComputedStyle(el).visibility==='visible' && !el.closest('[inert],[hidden]')`
  const rail = `[...document.querySelectorAll('[data-testid=right-sidebar]')].find(${visible})`
  const files = `[...(${rail})?.querySelectorAll('[data-testid=files-tab]') ?? []].find(${visible})`
  if (!(await page.evaluate<boolean>(`Boolean(${files})`))) {
    const railOpen = `Boolean(${rail})`
    if (!(await page.evaluate<boolean>(railOpen)))
      if (
        await page.evaluate<boolean>(`(() => {
          document.querySelectorAll('[data-person-show-files]').forEach(b=>b.removeAttribute('data-person-show-files'));
          const button=[...document.querySelectorAll('[data-testid=sidebar-button][aria-label$="Show the agent and files"]')].find(${visible});
          button?.setAttribute('data-person-show-files','true');
          return Boolean(button);
        })()`)
      )
        await page.click('[data-person-show-files="true"]')
    await page.waitFor(`(${reader}) || (${railOpen})`)
    if (await page.evaluate<boolean>(reader)) return
    await page.evaluate(`(() => {
      document.querySelectorAll('[data-person-files-tab]').forEach(b=>b.removeAttribute('data-person-files-tab'));
      [...(${rail}).querySelectorAll('#rs-tab-files')].find(${visible}).setAttribute('data-person-files-tab','true');
    })()`)
    await page.click('[data-person-files-tab="true"]')
  }
  await page.waitFor(`(${reader}) || (${files})?.textContent.includes(${JSON.stringify(name)})`)
  if (await page.evaluate<boolean>(reader)) return
  await page.evaluate(
    `document.querySelectorAll('[data-person-reader]').forEach(b=>b.removeAttribute('data-person-reader'));[...(${files}).querySelectorAll('button')].find(b=>(${visible})(b) && b.textContent.includes(${JSON.stringify(name)})).setAttribute('data-person-reader','true')`,
  )
  await page.click("[data-person-reader]")
  await page.waitFor(reader)
}
