import { expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("a large Plan keeps long outline links inside their column and jumps to their heading", async () => {
  const repo = await tmpRepo()
  const trace = await runAgent(repo, "verify long plan records", { gate: leaveAtPlan })
  const heading = "A research finding that describes several independent constraints ".repeat(4)
  // Raw records are not shown as documents any more (they are revealed in the file manager), so
  // the long document is the task's own Plan: forty findings after what it holds.
  const research = join(repo.repo, "docs/plans", trace.taskSlug, "01-plan.md")
  await Bun.write(
    research,
    `${await Bun.file(research).text()}\n${Array.from({ length: 40 }, (_, index) => `## ${index + 1}. ${heading}\n\nEvidence for this finding.\n`).join("\n")}`,
  )
  const server = await startCockpit(repo)
  const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
  const chrome = findChrome()
  if (chrome === null) throw new Error("Chrome is required")
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 700 } })
  try {
    // The Plan step draws its page; the Reader holds the file whole, with the outline of every
    // heading. A link to one heading (as the page's "More in this document" strip gives) opens it.
    const page = await browser.open(
      `${server.base}/?token=${server.token}&in=app#/task/${encodeURIComponent(tasks[0]?.id ?? "")}/01-plan.md/summary`,
    )
    await page.waitFor("document.querySelector('[data-testid=\"doc-outline\"] button')")
    expect(
      await page.evaluate<boolean>(`(() => {
        const nav=document.querySelector('[data-testid="doc-outline"]');
        const rect=nav.getBoundingClientRect();
        return [...nav.querySelectorAll('button')].every(button=>button.getBoundingClientRect().right<=rect.right+1);
      })()`),
    ).toBe(true)
    // The Sections button stands where the page is narrower than its outline column needs: with the
    // right sidebar open. It is the same element for the whole test, found by its own test id (a
    // mark set on it from here would be lost when the page draws it again), and the sidebar's own
    // opening, which follows the page's measuring, is waited for before the button is used.
    const sections = '[data-testid="outline-button"]'
    const sectionsShown = `(() => { const b = document.querySelector('${sections}'); return b !== null && b.getBoundingClientRect().width > 0 })()`
    await page.waitFor(sectionsShown, 8000).catch(async () => {
      // Still closed once the layout has settled: the person opens the sidebar, as the key does.
      await page.press("]")
      await page.waitFor(sectionsShown)
    })
    await page.click(sections)
    await page.waitFor("document.querySelector('[data-slot=popover-content] ol button')")
    // The popover takes focus once its opening animation has finished, and focusing its first link
    // scrolls the list to the top: the list is used after that, as a person uses it.
    await page.waitFor(`(() => {
      const p=document.querySelector('[data-slot="popover-content"]');
      if(!p) return false;
      const r=p.getBoundingClientRect();
      return r.width>0 && r.height>0 && r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth && getComputedStyle(p).visibility==='visible' && p.contains(document.activeElement);
    })()`)
    expect(
      await page.evaluate<boolean>(`(() => {
      const list=document.querySelector('[data-testid="outline-scroll"]');
      return list.scrollHeight>list.clientHeight && list.clientHeight>0;
    })()`),
    ).toBe(true)
    const shots = process.env.QUALITYLAYER_OUTLINE_SHOTS
    if (shots) await Bun.write(join(shots, "outline-short-desktop.png"), await page.screenshot())
    // The agents' file is listed last under For agents (not approved); the last heading of the
    // document itself is the one before it.
    const entries = await page.evaluate<string[]>(
      "[...document.querySelectorAll('[data-slot=popover-content] ol li button')].map(button=>button.textContent.trim().replace(/\\s+/g,' '))",
    )
    expect(entries.at(-1)).toMatch(/^For agents/)
    expect(entries.at(-2)).toMatch(/^40\. /)
    await page.click('[data-slot="popover-content"] ol li:nth-last-child(2) button')
    await page.waitFor(
      "document.querySelector('.page .jump-target')?.textContent.startsWith('40.')",
    )
    const visibleLast = `[...document.querySelectorAll('.page h2')].some(h=>{const r=h.getBoundingClientRect();return h.textContent.startsWith('40.') && r.width>0 && r.height>0 && r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth && getComputedStyle(h).visibility==='visible' && h.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})`
    await page.waitFor(visibleLast)
    expect(await page.evaluate<boolean>(visibleLast)).toBe(true)
    // The reader keeps the heading in place while the page settles, until the person scrolls. Its
    // first measure arrives a frame or two after the jump; a script that scrolls before it would be
    // pulled back, which a person who reads first is not.
    await page.evaluate(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))",
    )
    if (shots) await Bun.write(join(shots, "outline-last-heading.png"), await page.screenshot())
    await page.click(sections)
    await page.waitFor("document.querySelector('[data-slot=popover-content] ol button')")
    await page.press("Escape")
    await page.waitFor("document.querySelector('[data-slot=popover-content]') === null")
    expect(
      await page.evaluate<boolean>(
        `document.activeElement === document.querySelector('${sections}')`,
      ),
    ).toBe(true)
    expect(page.errors).toEqual([])
    await page.viewport(390, 1000)
    if (
      !(await page.evaluate<boolean>(
        "document.querySelector('[data-testid=right-sidebar]')?.getBoundingClientRect().width>0&&!document.querySelector('[data-testid=right-sidebar]')?.inert",
      ))
    )
      await page.press("]")
    await page.click("#rs-tab-files")
    const researchRow = '[data-testid="files-tab"] li[data-file="01-plan.md"][data-selected]'
    const researchFile = `${researchRow} button[aria-label="Plan 01-plan.md"]`
    await page.waitFor(`document.querySelector('${researchFile}')?.getBoundingClientRect().width>0`)
    expect(
      await page.evaluate<boolean>(`(() => {
        const row=document.querySelector('${researchRow}');
        const rect=row.getBoundingClientRect();
        const buttons=[...row.querySelectorAll('button')];
        const labels=buttons.map(button=>button.getAttribute('aria-label'));
        const boxes=buttons.map(button=>button.getBoundingClientRect());
        return rect.width>0 && rect.left>=0 && rect.right<=innerWidth &&
          labels.length===4 && labels[0]==='Plan 01-plan.md' &&
          labels[1]==='Copy path' && labels[2]==='Open file' &&
          ['Show in Finder','Show in File Explorer','Show in folder'].includes(labels[3]) &&
          buttons.every(button=>!button.disabled) &&
          boxes.every(box=>box.width>0 && box.height>0 && box.left>=rect.left-1 && box.right<=rect.right+1) &&
          boxes.every((box,index)=>boxes.slice(index+1).every(other=>box.right<=other.left+1 || other.right<=box.left+1 || box.bottom<=other.top+1 || other.bottom<=box.top+1));
      })()`),
    ).toBe(true)
    expect(
      await page.evaluate<string>(
        `document.querySelector('${researchFile}').getAttribute('title')`,
      ),
    ).toBe(research)
    await page.hover(`${researchRow} button[aria-label="Copy path"]`)
    await page.waitFor(
      `[...document.querySelectorAll('[role="tooltip"]')].some(tooltip=>tooltip.textContent===${JSON.stringify(research)})`,
    )
    await page.click(researchFile)
    await page.waitFor(
      "location.hash.endsWith('/01-plan.md') && [...document.querySelectorAll('[data-testid=doc-reader] h2')].some(heading=>heading.textContent.startsWith('40.'))",
    )
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
