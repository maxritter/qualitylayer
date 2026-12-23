// What the person sees, kept and checked: every step's task page and Agent tab at two window
// sizes in both themes, each with axe, horizontal overflow, clipped text and text touching an edge.
// Also reads the visible state the invariants are judged on. Reading the page is observation only.

import { writeFileSync } from "node:fs"
import { join } from "node:path"
import AxeBuilder from "@axe-core/playwright"
import type { Page } from "@playwright/test"

export const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900 },
  { name: "1024", width: 1024, height: 720 },
] as const
export const THEMES = ["light", "dark"] as const

export type LayoutIssue = {
  kind: "page-overflow" | "clipped" | "edge" | "offscreen"
  text: string
  where: string
}
export type ScreenRecord = {
  step: number
  label: string
  view: "task" | "agent"
  viewport: string
  theme: string
  file: string
  axe: { id: string; impact: string | null; nodes: number; target: string }[]
  layout: LayoutIssue[]
  ms: number
}

/** The visible state of the task page, read the way a person reads it. */
export type VisibleState = {
  route: string
  title: string | null
  statusState: string | null
  statusWords: string | null
  topAgent: string | null
  composerAgent: string | null
  composerEnabled: boolean
  footerText: string | null
  /** Buttons, radios and fields that move the task forward, by their visible name. */
  turnControls: string[]
  questionCards: { kind: string; title: string; controls: string[]; width: number }[]
  dialogs: { name: string; controls: string[] }[]
  /** The stage's switch offers its Code side. */
  codeSide: boolean
  agentTabSelected: boolean
  agentTerminalText: string
}

const LAYOUT_PROBE = `(() => {
  const issues = []
  const name = el => {
    const id = el.getAttribute('data-testid'); if (id) return '[data-testid=' + id + ']'
    const label = el.getAttribute('aria-label'); if (label) return el.tagName.toLowerCase() + '[aria-label="' + label.slice(0, 40) + '"]'
    return el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '')
  }
  if (document.documentElement.scrollWidth > innerWidth + 1)
    issues.push({ kind: 'page-overflow', text: 'scrollWidth ' + document.documentElement.scrollWidth + ' > ' + innerWidth, where: 'html' })
  const visible = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05 }
  const all = [...document.querySelectorAll('body *')].filter(el => !el.closest('[aria-hidden="true"], .xterm, .cv-chip-measure, [data-measure]'))
  let clipped = 0, edges = 0, off = 0
  const until = performance.now() + 1500
  for (const el of all) {
    if (performance.now() > until) { issues.push({ kind: 'clipped', text: 'layout probe stopped at its time budget', where: 'probe' }); break }
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1)
    if (!own) continue
    if (!visible(el)) continue
    const s = getComputedStyle(el)
    const text = el.textContent.trim().replace(/\\s+/g, ' ').slice(0, 80)
    const r = el.getBoundingClientRect()
    if ((s.overflowX === 'hidden' || s.overflowX === 'clip' || s.overflow === 'hidden') && el.scrollWidth > el.clientWidth + 1 && s.textOverflow !== 'ellipsis' && !s.webkitLineClamp?.match(/^\\d/) && clipped < 12) {
      clipped++; issues.push({ kind: 'clipped', text, where: name(el) })
    }
    if ((r.right > innerWidth + 1 || r.left < -1) && off < 8 && s.position !== 'fixed') { off++; issues.push({ kind: 'offscreen', text, where: name(el) }) }
    // Text touching the edge of the box drawn around it (a border or a filled background).
    let box = el, depth = 0, frame = null
    while (box && box !== document.body && depth++ < 6) {
      const b = getComputedStyle(box)
      const framed = parseFloat(b.borderLeftWidth) > 0 || parseFloat(b.borderRightWidth) > 0 || (b.backgroundColor !== 'rgba(0, 0, 0, 0)' && b.backgroundColor !== 'transparent')
      if (framed && box !== el) { frame = box; break }
      if (framed && box === el && (parseFloat(b.paddingLeft) > 0 || parseFloat(b.paddingRight) > 0)) break
      box = box.parentElement
    }
    box = frame
    if (box && edges < 12) {
      const range = document.createRange(); range.selectNodeContents(el)
      const t = range.getBoundingClientRect(), bb = box.getBoundingClientRect()
      const b = getComputedStyle(box)
      const inner = { left: bb.left + parseFloat(b.borderLeftWidth), right: bb.right - parseFloat(b.borderRightWidth) }
      if (t.width > 0 && bb.width > t.width + 8 && (t.left - inner.left < 2 || inner.right - t.right < 2) && t.left >= inner.left - 1) {
        edges++; issues.push({ kind: 'edge', text, where: name(el) + ' in ' + name(box) })
      }
    }
  }
  return issues
})()`

const VISIBLE_STATE = `(() => {
  const vis = el => { if (!el) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !el.closest('[inert]') }
  const label = el => (el.getAttribute('aria-label') || el.innerText || el.value || '').trim().replace(/\\s+/g, ' ').slice(0, 80)
  const enabled = el => !el.disabled && el.getAttribute('aria-disabled') !== 'true'
  const view = document.querySelector('[data-testid="task-view"]') || document.body
  const ACTION = /^(Approve|Approve Plan|Approve & start|Approve and start|Choose where to build|Start the build|Start the build on the Plan|Start planning|Code · \\d+|Agree|Looks right|Yes|Send|Send changes|Continue|Answer|Answer in the terminal|Start|Copy prompt|Copy|Open the window|Restore|Resume|Try again|Retry|Ship|Merge|Open pull request|Create pull request|Done)\\b/i
  const controls = [...view.querySelectorAll('button, [role="radio"], [role="option"], textarea, input[type="text"]')].filter(el => vis(el) && enabled(el))
  const turnControls = controls.filter(el => ACTION.test(label(el)) || el.closest('[data-testid="focus-card"], [data-testid="question-batch"], [data-testid=batch-question], [data-testid="interaction-now"], [data-testid="plan-turn"]') || /focus-choice|batch-choice/.test(el.getAttribute('data-testid') || '')).map(label)
  const cardSel = '[data-testid="focus-card"], [data-testid="question-batch"], [data-testid=batch-question], .cv-ask, [data-testid="asked-outside"], section[aria-label*="waiting for your answer"], [data-testid="need-card"]'
  const questionCards = [...document.querySelectorAll(cardSel)].filter(vis).map(card => ({
    kind: card.getAttribute('data-testid') || card.className.split(' ')[0] || card.tagName,
    title: (card.querySelector('h2, h3, header, .cv-ask-tag')?.innerText || card.getAttribute('aria-label') || '').trim().slice(0, 140),
    controls: [...card.querySelectorAll('button, [role="radio"], textarea, input')].filter(el => vis(el) && enabled(el)).map(label),
    width: Math.round(card.getBoundingClientRect().width),
  }))
  const dialogs = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter(vis).map(d => ({
    name: (d.getAttribute('aria-label') || d.querySelector('h2, [id$="title"]')?.innerText || '').trim().slice(0, 80),
    controls: [...d.querySelectorAll('button, [role="radio"], [role="combobox"], textarea')].filter(el => vis(el) && enabled(el)).map(label),
  }))
  const pill = document.querySelector('[data-testid="status-pill"]')
  const chip = [...document.querySelectorAll('button[aria-label^="Agent status ·"]')].find(vis)
  const composer = [...document.querySelectorAll('textarea[placeholder^="Message "]')].find(vis)
  const footer = [...document.querySelectorAll('.cv-session-meta')].find(vis)
  const agentTab = [...document.querySelectorAll('#rs-tab-conversation, #rs-tab-terminal')].find(t => t.getAttribute('aria-selected') === 'true' && vis(t))
  const tree = [...document.querySelectorAll('[data-terminal-surface] .xterm-accessibility-tree, .xterm-accessibility-tree')].find(el => el.closest('[data-run-active="true"]') || vis(el))
  return {
    route: location.hash,
    title: document.querySelector('[data-testid="task-head"] h1, h1')?.innerText?.trim() ?? null,
    statusState: pill?.dataset.state ?? chip?.dataset.state ?? null,
    statusWords: (pill?.innerText || chip?.getAttribute('aria-label') || '').trim().slice(0, 140) || null,
    topAgent: chip ? chip.getAttribute('aria-label').split(' · ')[1] ?? null : null,
    composerAgent: composer ? composer.placeholder.replace(/^Message /, '') : null,
    composerEnabled: Boolean(composer && !composer.disabled),
    footerText: footer ? footer.innerText.trim().replace(/\\s+/g, ' ').slice(0, 160) : null,
    turnControls,
    questionCards,
    dialogs,
    codeSide: [...document.querySelectorAll('button, a')].some(el => vis(el) && /^Code · \\d+ files?$/.test(label(el))),
    agentTabSelected: Boolean(agentTab),
    agentTerminalText: tree ? [...tree.children].map(r => r.textContent ?? '').join('\\n').slice(-4000) : '',
  }
})()`

export async function visibleState(page: Page): Promise<VisibleState> {
  return page.evaluate(VISIBLE_STATE) as Promise<VisibleState>
}

async function axe(page: Page): Promise<ScreenRecord["axe"]> {
  try {
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .exclude(".xterm")
      .analyze()
    return result.violations.map((v) => ({
      id: v.id,
      impact: v.impact ?? null,
      nodes: v.nodes.length,
      target: String(v.nodes[0]?.target?.[0] ?? ""),
    }))
  } catch (error) {
    return [{ id: "axe-error", impact: null, nodes: 0, target: String(error).slice(0, 200) }]
  }
}

/** The agent's side of the panel: its conversation, or its terminal where there is no conversation. */
const agentTabs = (page: Page) =>
  page.locator("#rs-tab-conversation, #rs-tab-terminal").filter({ visible: true })

/** Opens the agent beside the page the way a person does: its tab, or first the button that shows the side panel. */
export async function openAgentTab(page: Page): Promise<boolean> {
  const tabs = agentTabs(page)
  if ((await tabs.count().catch(() => 0)) === 0) {
    const toggle = page.getByTestId("sidebar-button").filter({ visible: true }).first()
    if (!(await toggle.isVisible().catch(() => false))) return false
    await toggle.click().catch(() => {})
    await page.waitForTimeout(400)
  }
  if ((await tabs.count().catch(() => 0)) === 0) return false
  // One of the two already shows: the person sees the agent and presses nothing.
  if ((await tabs.and(page.locator('[aria-selected="true"]')).count()) === 0)
    await tabs
      .first()
      .click()
      .catch(() => {})
  return true
}

/** Every step: both window sizes, both themes, the task page and the agent, each checked. */
export async function captureStep(
  page: Page,
  out: string,
  step: number,
  label: string,
): Promise<ScreenRecord[]> {
  const records: ScreenRecord[] = []
  const before = page.viewportSize() ?? { width: 1440, height: 900 }
  const stem = `${String(step).padStart(3, "0")}-${label.replace(/[^a-z0-9]+/gi, "-").slice(0, 48)}`
  const files = page.locator("#rs-tab-files").filter({ visible: true }).first()
  const readFiles = (await files.getAttribute("aria-selected").catch(() => null)) === "true"
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    for (const theme of THEMES) {
      await page.emulateMedia({ colorScheme: theme })
      await page.waitForTimeout(450)
      for (const view of ["task", "agent"] as const) {
        if (view === "agent" && !(await openAgentTab(page))) continue
        if (view === "agent") await page.waitForTimeout(600)
        const file = join(out, "screens", `${stem}-${view}-${viewport.name}-${theme}.png`)
        const begun = Date.now()
        await page.screenshot({ path: file }).catch(() => {})
        // Contrast and roles do not change with the window size: axe runs at 1440 in each theme.
        const checked = viewport.name === "1440" ? await axe(page) : []
        const layout = ((await page.evaluate(LAYOUT_PROBE).catch(() => [])) as LayoutIssue[]) ?? []
        records.push({
          step,
          label,
          view,
          viewport: viewport.name,
          theme,
          file,
          axe: checked,
          layout,
          ms: Date.now() - begun,
        })
      }
      // Back to what the person had chosen, so the next size starts from the same panel.
      if (readFiles) await files.click({ timeout: 1500 }).catch(() => {})
    }
  }
  await page.setViewportSize(before)
  await page.emulateMedia({ colorScheme: "light" })
  writeFileSync(join(out, "screens", `${stem}.json`), `${JSON.stringify(records, null, 2)}\n`)
  return records
}
