import { expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, launchChrome, skipAppTour } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { taskFolder, writePlanBody } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { answerHereInstead } from "../release/person-actions.ts"

test.concurrent("keyboard answers retry once, show their artifact once, and polling names the receiving agent", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  repo.env.CODEX_THREAD_ID = "keyboard-receipts"
  let server: Awaited<ReturnType<typeof startCockpit>> | undefined
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined
  try {
    const start = await repo.run(["task", "start", "choose a version display", "--app"])
    const slug = String(start.json.task)
    await writePlanBody(repo.repo, slug)
    await Bun.write(
      join(taskFolder(repo.repo, slug), "artifacts", "version-display.html"),
      '<!doctype html><html><head><title>Version display</title><meta name="viewport" content="width=800"></head><body style="font-family:system-ui;padding:32px"><h1>Version display</h1><p>The command prints the package version.</p></body></html>',
    )
    const batch = {
      id: "keyboard-batch",
      questions: [1, 2, 3].map((n) => ({
        id: `keyboard-q${n}`,
        question: `Where should version ${n} appear?`,
        grade: 3,
        choices: [
          {
            label: "In the command output",
            facts: ["Works without the App."],
            diagram: "graph LR; A[Package version]-->B[Command output]",
            evidence:
              n === 1
                ? [{ label: "Version display", href: "artifacts/version-display.html" }]
                : [{ label: "Package version" }],
          },
          {
            label: "In the App",
            facts: ["Needs a running App."],
            diagram: "graph LR; A[Package version]-->C[App header]",
            evidence:
              n === 1
                ? [{ label: "Same artifact", href: "artifacts/version-display.html" }]
                : [{ label: "App header" }],
          },
        ],
        recommended: 0,
        points: [n],
      })),
    }
    expect((await repo.run(["question", "ask", "--batch", JSON.stringify(batch)])).json.ok).toBe(
      true,
    )
    server = await startCockpit(repo)
    const row = ((await server.json("/api/tasks")).tasks as { id: string }[])[0]
    const chrome = findChrome()
    if (!row || !chrome) throw new Error("The keyboard fixture needs its task and Chrome.")
    browser = await launchChrome(chrome, {
      window: { width: 1360, height: 1100 },
      env: repo.env,
    })
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(row.id)}/01-plan.md`,
    )
    await answerHereInstead(page)
    await page.waitFor("document.querySelector('[data-testid=artifact-preview] iframe')")
    if (await page.evaluate<boolean>("document.querySelector('[data-testid=right-sidebar]').inert"))
      await page.press("]")
    await page.click("#rs-tab-files")
    await page.waitFor(
      "document.querySelector('[data-testid=files-tab] [data-testid=document-row][data-step=plan]').dataset.state === 'your turn'",
    )
    expect(
      await page.evaluate<boolean>(
        "!!document.querySelector('[data-testid=files-tab] [data-testid=selected-file-path] button[data-testid=document-row][title]')",
      ),
    ).toBe(true)
    await page.waitFor(
      "document.querySelector('[data-testid=files-tab] [data-testid=artifact-row]')",
    )
    expect(
      await page.evaluate<boolean>(
        "!!document.querySelector('[data-testid=files-tab] .dg-priv, [data-testid=files-tab] .dg-row, [data-testid=files-tab] img')",
      ),
    ).toBe(false)
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=files-tab] [data-testid=artifact-row]').textContent",
      ),
      // Still a sparse row: the name, then only what it drafts on (no purpose, date or picture).
    ).toBe("version-display")
    // What was a word on the row is the blue dot's tooltip.
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=files-tab] [data-testid=artifact-row] [data-testid=artifact-new]').title",
      ),
    ).toBe("New · not in the Library")
    // The Files tab and the artifact row come from the task's own data; the question card is drawn
    // when the turn's snapshot arrives, a moment later on a busy machine. M belongs to that card.
    await answerHereInstead(page)
    await page.waitFor("document.querySelector('[data-testid=question-batch]')")
    await page.press("M")
    // M opens the small choice in place, with its first option ready; its own-words field takes focus
    // when picked, and Esc closes the choice and returns to the Tell me more link.
    await page.waitFor(
      "document.activeElement?.tagName === 'BUTTON' && document.activeElement.textContent === \"I don't get the question\" && document.activeElement.closest('[data-testid=more-pick]')?.getAttribute('aria-label') === 'What would help?'",
    )
    await page.click("[data-testid=more-pick] input")
    await page.waitFor(
      "document.activeElement?.tagName === 'INPUT' && document.activeElement.getAttribute('aria-label') === 'Ask something specific about this question'",
    )
    await page.press("Escape")
    await page.waitFor(
      "!document.querySelector('[data-testid=more-pick]') && document.activeElement?.matches('button[aria-keyshortcuts=M][aria-expanded=false]') && document.activeElement.textContent.includes('Tell me more')",
    )
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=batch-question]').dataset.questionId",
      ),
    ).toBe("keyboard-q1")
    expect(
      await page.evaluate<number>(
        "document.querySelectorAll('[data-testid=artifact-preview]').length",
      ),
    ).toBe(1)
    // One row names the screen and ends in Open in card; the preview keeps no header of its own.
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=question-screen] .gal-act button')?.textContent?.trim() ?? ''",
      ),
    ).toBe("Open in card")
    expect(
      await page.evaluate<number>(
        "document.querySelectorAll('[data-testid=artifact-preview] .bar').length",
      ),
    ).toBe(0)
    const refreshed = {
      ...batch,
      questions: batch.questions.map((q) => ({
        ...q,
        why: "Updated findings",
        choices: q.choices.map((choice) => ({
          ...choice,
          facts: ["Current package findings"],
          diagram: "graph LR; Updated[Current package]-->Choice[Version display]",
          evidence: choice.evidence.map((e) => ({ ...e, label: "Current decision evidence" })),
        })),
      })),
    }
    expect(
      (await repo.run(["question", "ask", "--batch", JSON.stringify(refreshed)])).json.ok,
    ).toBe(true)
    await page.waitFor(
      "document.querySelector('.cl-facts')?.textContent.includes('Current package findings')",
    )
    await page.waitFor(
      "document.querySelector('.qbc .mermaid-body svg')?.textContent.includes('Current package')",
    )
    // The refreshed evidence is the agents' record: the card never shows it.
    expect(await page.evaluate<string>("document.querySelector('.qbc').textContent")).not.toContain(
      "Current decision evidence",
    )
    expect(await page.evaluate<string>("document.querySelector('.qbc-why').textContent")).toContain(
      "Updated findings",
    )
    for (const width of [1440, 760, 390])
      for (const theme of ["light", "dark"]) {
        if (
          width === 390 &&
          (await page.evaluate<boolean>(
            "Boolean(document.querySelector('[aria-label=\"Close the sidebar\"]')?.getBoundingClientRect().width)",
          ))
        ) {
          await page.click('[aria-label="Close the sidebar"]')
        }
        await page.viewport(width, 900)
        await page.evaluate(
          `document.documentElement.dataset.theme='${theme}';document.documentElement.classList.toggle('dark',${theme === "dark"});true`,
        )
        await page.waitFor(
          "document.querySelector('[data-testid=batch-question]') && document.querySelector('[data-testid=artifact-preview] iframe')",
        )
        // The facts read at AA contrast on the card's surface in both themes.
        await page.waitFor(`(() => {
          const rgb = (c) => c.match(/[0-9.]+/g).slice(0, 3).map(Number)
          const lum = (c) => rgb(c).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0)
          const fg = lum(getComputedStyle(document.querySelector('.cl-facts')).color)
          const bg = lum(getComputedStyle(document.body).backgroundColor)
          return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) >= 4.5
        })()`)
        await page.waitFor(
          "document.documentElement.scrollWidth <= document.documentElement.clientWidth",
        )
        expect(
          await page.evaluate<boolean>(`(() => {
        const card=document.querySelector('[data-testid=batch-question]').getBoundingClientRect();
        return Array.from(document.querySelectorAll('[data-testid=batch-choice],[data-testid=artifact-preview]')).every(el=>{const box=el.getBoundingClientRect();return box.width>0&&box.left>=card.left&&box.right<=card.right})
      })()`),
        ).toBe(true)
        if (process.env.QUALITYLAYER_SHELL_SHOTS)
          await Bun.write(
            join(
              process.env.QUALITYLAYER_SHELL_SHOTS,
              `slice-12-${width}${theme === "dark" ? "-dark" : ""}.png`,
            ),
            await page.screenshot(),
          )
      }
    // Full size is one step past the card: Open in card, then the card's Open full size.
    await page.click("[data-testid=question-screen] .gal-act button")
    await page.waitFor("document.querySelector('[data-testid=artifact-preview-overlay]')")
    await page.evaluate(
      "[...document.querySelectorAll('[data-testid=artifact-preview-overlay] button')].find(button=>/Open full size/.test(button.textContent ?? '')).setAttribute('data-shell-full-size','true');true",
    )
    await page.click("[data-shell-full-size]")
    await page.waitFor("document.querySelector('[data-testid=artifact-canvas] iframe')")
    await page.viewport(1440, 900)
    await page.waitFor(
      "document.querySelector('[data-testid=task-head] [data-testid=interaction-agent-chip]')?.getBoundingClientRect().width > 0",
    )
    expect(await page.evaluate<boolean>("!!document.querySelector('.dg-bar .q-st')")).toBe(false)
    await page.click("[data-testid=task-head] [data-testid=interaction-agent-chip]")
    await page.waitFor("document.querySelector('[data-testid=interaction-status-panel]')")
    // The panel has no Cost of its own.
    expect(
      await page.evaluate<boolean>(
        "!document.querySelector('[data-testid=status-panel-body] footer button')",
      ),
    ).toBe(true)
    await page.press("Escape")
    await page.waitFor("!document.querySelector('[data-testid=interaction-status-panel]')")
    // The artifact's tools take the header's room: Cost waits on the step page.
    expect(
      await page.evaluate<boolean>(
        "!document.querySelector('[data-testid=task-header-actions]') && document.querySelector('[data-testid=task-head]').contains(document.querySelector('[role=toolbar][aria-label=Artifact]'))",
      ),
    ).toBe(true)
    await page.viewport(390, 900)
    expect(
      await page.evaluate<number>(
        "Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)",
      ),
    ).toBe(0)
    if (process.env.QUALITYLAYER_SHELL_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_SHELL_SHOTS, "slice-12-artifact-full-size-760.png"),
        await page.screenshot(),
      )
    expect(
      await page.evaluate<number>(
        "document.querySelectorAll('[data-testid=artifact-preview]').length",
      ),
    ).toBe(0)
    await page.waitFor(
      "innerWidth===390 && document.querySelector('[data-testid=artifact-canvas] iframe')?.getBoundingClientRect().width > 0",
    )
    await page.evaluate(
      "document.querySelector('.dg-bar .back').scrollIntoView({block:'center',behavior:'instant'});new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
    )
    await page.waitFor(
      "(() => {const el=document.querySelector('.dg-bar .back');if(!el)return false;const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.width>0 && r.height>0 && el.contains(hit)})()",
    )
    const backHit = await page.evaluate<{ clear: boolean; control: string; hit: string | null }>(
      `(() => {const el=document.querySelector('.dg-bar .back'),r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {clear:el.contains(hit),control:el.outerHTML,hit:hit?.outerHTML??null}})()`,
    )
    expect(backHit.clear, JSON.stringify(backHit)).toBe(true)
    await page.click(".dg-bar .back")
    await page.waitFor(
      "document.querySelector('[data-testid=batch-question]')?.dataset.questionId==='keyboard-q1'",
    )
    // The batch was asked again from the terminal above: it is a preview until the person answers here.
    await answerHereInstead(page)
    await page.evaluate(`window.__keyboardFetch=window.fetch;window.__keyboardCalls=0;window.fetch=(url,init)=>{
      if(String(url).endsWith('/interaction/turn/answer') && ++window.__keyboardCalls===1) return Promise.reject(new TypeError('The App lost the connection.'));
      return window.__keyboardFetch(url,init)
    };true`)
    await page.click(".qbc .question-composer textarea")
    await page.type(".qbc .question-composer textarea", "Keep the command")
    await page.press("Enter", 8)
    await page.type(".qbc .question-composer textarea", "and its version")
    expect(
      await page.evaluate<string>(
        "document.querySelector('.qbc .question-composer textarea').value",
      ),
    ).toBe("Keep the command\nand its version")
    await page.press("Enter")
    await page.waitFor(
      "document.querySelector('.ir-draft-error')?.textContent.includes('The App cannot reach QualityLayer')",
    )
    if (process.env.QUALITYLAYER_SHELL_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_SHELL_SHOTS, "slice-12-retry-760.png"),
        await page.screenshot(),
      )
    expect(
      await page.evaluate<string>(
        "document.querySelector('.qbc .question-composer textarea').value",
      ),
    ).toBe("Keep the command\nand its version")
    await page.evaluate(
      "window.__retryClicks=[];for(const kind of ['pointerdown','pointerup','click','focusin','scroll'])document.addEventListener(kind,event=>{const b=document.querySelector('.qbc .question-composer button[type=submit]'),r=b?.getBoundingClientRect();window.__retryClicks.push({kind,target:event.target.tagName,text:event.target.textContent?.slice(0,80),x:event.clientX,y:event.clientY,hit:event.clientX===undefined?null:document.elementFromPoint(event.clientX,event.clientY)?.tagName,button:r?{x:r.x,y:r.y,width:r.width,height:r.height}:null,active:document.activeElement?.tagName,scroll:document.querySelector('[data-testid=task-scroll]')?.scrollTop});},true);true",
    )
    await page.waitFor(
      "document.querySelector('.ir-draft-error')?.textContent.includes('The App cannot reach QualityLayer') && document.querySelector('.qbc .question-composer button[type=submit]')?.getAttribute('aria-label')==='Try again' && !document.querySelector('.qbc .question-composer button[type=submit]').disabled",
    )
    await page.evaluate(
      "(() => {const button=document.querySelector('.qbc .question-composer button[type=submit]');button.scrollIntoView({block:'center',behavior:'instant'});window.__retryButtonGeometry=null;window.__retryButtonStable=0;return true})()",
    )
    await page.waitFor(
      `(() => {
      const button=document.querySelector('.qbc .question-composer button[type=submit]');
      if(!button || button.disabled || document.querySelector('[data-testid=batch-question]')?.dataset.questionId!=='keyboard-q1') return false;
      const rect=button.getBoundingClientRect(), hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
      const geometry=[rect.left,rect.top,rect.width,rect.height].map(value=>Math.round(value*10)/10).join(',');
      window.__retryButtonStable=geometry===window.__retryButtonGeometry?window.__retryButtonStable+1:0;
      window.__retryButtonGeometry=geometry;
      return window.__retryButtonStable>=3 && rect.width>0 && rect.top>=0 && rect.bottom<=innerHeight && rect.left>=0 && rect.right<=innerWidth && (hit===button || button.contains(hit));
    })()`,
      5000,
    )
    await page.click(".qbc .question-composer button[type=submit]")
    try {
      await page.waitFor(
        "document.querySelector('[data-testid=batch-question]')?.dataset.questionId==='keyboard-q2'",
      )
    } catch (cause) {
      const ui = await page.evaluate(
        "({calls:window.__keyboardCalls,clicks:window.__retryClicks.slice(-12),hash:location.hash,questions:[...document.querySelectorAll('[data-testid=batch-question]')].map(q=>q.dataset.questionId),forms:[...document.querySelectorAll('.qbc .question-composer')].map(f=>({text:f.querySelector('textarea')?.value,submit:f.querySelector('button[type=submit]')?.textContent,disabled:f.querySelector('button[type=submit]')?.disabled,error:f.querySelector('.ir-draft-error')?.textContent})),artifact:!!document.querySelector('[data-testid=artifact-canvas]'),active:document.activeElement?.tagName})",
      )
      const data = await server.json(`/api/tasks/${encodeURIComponent(row.id)}/interaction`)
      const turn = (
        data.interaction as
          | { turn?: import("../../src/interaction/contracts.ts").TurnSnapshot }
          | undefined
      )?.turn
      console.error(
        "Keyboard retry diagnostic",
        JSON.stringify({
          ui,
          saved: {
            questions: turn?.questions.map((q) => q.id),
            answered: turn?.answered.map((a) => ({ id: a.id, choice: a.choice })),
            receipts: turn?.receipts.map((r) => ({ id: r.id, state: r.state })),
          },
        }),
      )
      throw cause
    }
    expect(await page.evaluate<number>("window.__keyboardCalls")).toBe(2)
    await page.waitFor(
      "document.querySelector('[data-testid=batch-receipt]')?.textContent.includes('Keep the command')",
    )
    expect(
      await page.evaluate<number>(
        "document.querySelectorAll('[data-testid=artifact-preview]').length",
      ),
    ).toBe(0)
    await page.viewport(1440, 900)
    if (await page.evaluate<boolean>("document.querySelector('[data-testid=right-sidebar]').inert"))
      await page.press("]")
    await page.click("#rs-tab-files")
    expect(await page.evaluate<string>("document.activeElement.id")).toBe("rs-tab-files")
    await page.press("2")
    await page.waitFor(
      "document.querySelector('[data-testid=batch-question]')?.dataset.questionId==='keyboard-q3'",
    )
    expect(await page.evaluate<number>("window.__keyboardCalls")).toBe(3)
    await page.waitFor(
      `fetch('/api/tasks/${encodeURIComponent(row.id)}/interaction/turn/receipts').then(r=>r.json()).then(r=>r.ok&&['keyboard-q1','keyboard-q2'].every(id=>r.receipts.some(receipt=>receipt.kind==='question'&&receipt.id.includes(':'+id+':')&&receipt.state==='saved')))`,
    )
    const received = await repo.run(["question", "poll"])
    expect(received.json.answered_meanwhile).toMatchObject([
      { id: "keyboard-q1", choice: "Keep the command\nand its version" },
      { id: "keyboard-q2", choice: "In the App" },
    ])
    await page.waitFor(
      "document.querySelector('[data-testid=batch-receipt]')?.textContent.includes('picked up by Codex')",
    )
    await page.waitFor(
      "(() => {const r=document.querySelector('[data-testid=batch-receipt]').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()",
    )
    if (process.env.QUALITYLAYER_SHELL_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_SHELL_SHOTS, "slice-12-receipt-760.png"),
        await page.screenshot(),
      )
    expect(
      await page.evaluate<number>(
        "Array.from(document.querySelectorAll('[data-testid=question-batch] [data-testid=batch-receipt]')).filter(el=>el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0 && el.textContent.includes('picked up by Codex')).length",
      ),
    ).toBe(1)
    // The open batch owns the page; the Reader shows the whole file and its recorded answers.
    expect(
      await page.evaluate<boolean>("document.querySelector('[data-testid=doc-reader]') === null"),
    ).toBe(true)
    await page.click("[data-testid=batch-read-document]")
    await page.waitFor("document.querySelector('[data-testid=doc-reader]')")
    for (const answer of ["Keep the command", "In the App"]) {
      const rows = `[...document.querySelectorAll('[data-testid=doc-reader] li')].filter(row=>row.textContent.includes(${JSON.stringify(answer)}))`
      await page.waitFor(`${rows}.length > 0`)
      expect(await page.evaluate<number>(`${rows}.length`)).toBe(1)
    }
    expect(page.errors).toEqual([])
  } finally {
    await browser?.close()
    await server?.kill()
    repo.cleanup()
  }
})

test.concurrent("grade-three choices keep their recommendation and diagram inside the question card", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  repo.env.CODEX_THREAD_ID = "batch-diagram-fit"
  let server: Awaited<ReturnType<typeof startCockpit>> | undefined
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined
  try {
    const start = await repo.run(["task", "start", "choose a version display", "--app"])
    const slug = String(start.json.task)
    await writePlanBody(repo.repo, slug)
    expect(
      (
        await repo.run([
          "question",
          "ask",
          "--batch",
          JSON.stringify({
            id: "diagram-fit",
            questions: [
              {
                id: "layout",
                question: "Where should the version appear?",
                grade: 3,
                points: [1],
                recommended: 0,
                choices: [
                  {
                    label: "In the command output",
                    facts: ["Works without opening the App."],
                    diagram:
                      "flowchart LR\n A[Read the package version] --> B[Print the version in the command output] --> C[Exit successfully]",
                    evidence: [{ label: "Package version" }],
                  },
                  {
                    label: "In the App",
                    facts: ["Needs a running App."],
                    diagram: "flowchart LR\n A[Open the App] --> B[Read the version]",
                    evidence: [{ label: "App header" }],
                  },
                ],
              },
            ],
          }),
          "--task",
          slug,
        ])
      ).json.ok,
    ).toBe(true)
    server = await startCockpit(repo)
    const row = present(((await server.json("/api/tasks")).tasks as { id: string }[])[0], "the row")
    browser = await launchChrome(present(findChrome(), "a Chrome install"), {
      window: { width: 1280, height: 1000 },
      env: repo.env,
    })
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(row.id)}/01-plan.md`,
    )
    await answerHereInstead(page)
    // The choices of a grade 2 or 3 question are one column of disclosures: the recommended one is open
    // with its facts and its diagram, the other shows its first fact until it is opened.
    await page.waitFor(
      "document.querySelectorAll('.cl-list > .cl-row').length === 2 && document.querySelectorAll('.cl-list .cl-facts').length === 1",
    )
    // Opening a row never picks it: the question stays open.
    await page.click("[data-testid=batch-choice-head][aria-expanded=false]")
    await page.waitFor("document.querySelectorAll('.cl-list .cl-facts').length === 2")
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=batch-question]').dataset.questionId",
      ),
    ).toBe("layout")
    await page.waitFor("document.querySelector('.qbc .mermaid-body svg')")
    for (const width of [1280, 390])
      for (const theme of ["light", "dark"]) {
        await page.viewport(width, 1000)
        await page.evaluate(
          `document.documentElement.dataset.theme='${theme}';document.documentElement.classList.toggle('dark',${theme === "dark"});true`,
        )
        await Bun.sleep(350)
        expect(
          await page.evaluate<boolean>(`(() => {
        const card = document.querySelector('[data-testid=batch-question]').getBoundingClientRect()
        return Array.from(document.querySelectorAll('[data-testid=batch-choice], .cl-rec, .qbc .visual')).every(el => {
          const box = el.getBoundingClientRect()
          return box.width > 0 && box.left >= card.left && box.right <= card.right
        })
      })()`),
        ).toBe(true)
        if (process.env.QUALITYLAYER_SHELL_SHOTS)
          await Bun.write(
            join(process.env.QUALITYLAYER_SHELL_SHOTS, `batch-diagram-${width}-${theme}.png`),
            await page.screenshot(),
          )
      }
    expect(page.errors).toEqual([])
  } finally {
    await browser?.close()
    await server?.kill()
    repo.cleanup()
  }
})

test.concurrent(`fresh Home uses the batch count and shows nothing needed after all answers`, async () => {
  const repo = await tmpRepo()
  repo.env.CODEX_THREAD_ID = "fresh-home"
  let server: Awaited<ReturnType<typeof startCockpit>> | undefined
  let browser: Awaited<ReturnType<typeof launchChrome>> | undefined
  try {
    const start = await repo.run(["task", "start", "answer a batch before opening Home", "--app"])
    const slug = String(start.json.task)
    await writePlanBody(repo.repo, slug)
    const batch = {
      id: "fresh-batch",
      questions: [1, 2, 3].map((n) => ({
        id: `fresh-${n}`,
        question: `Question ${n}?`,
        choices: [{ label: "Yes" }, { label: "No" }],
        recommended: 0,
        points: [1],
      })),
    }
    expect(
      (await repo.run(["question", "ask", "--batch", JSON.stringify(batch), "--task", slug])).json
        .ok,
    ).toBe(true)
    server = await startCockpit(repo)
    const list = async () =>
      (await present(server, "server").json("/api/tasks")).tasks as {
        id: string
        openItems: number
        needs: unknown[]
      }[]
    const row = present((await list())[0], "(await list())[0]")
    expect(row.openItems).toBe(3)
    for (const n of [3, 2, 1])
      expect(
        (
          await server.json(`/api/tasks/${encodeURIComponent(row.id)}/interaction/turn/answer`, {
            method: "POST",
            body: JSON.stringify({ batch: batch.id, id: `fresh-${n}`, choice: 0 }),
          })
        ).ok,
      ).toBe(true)
    expect((await list())[0]).toMatchObject({ openItems: 0, needs: [] })
    expect(
      (await repo.run(["question", "poll", "--task", slug])).json.answered_meanwhile,
    ).toHaveLength(3)
    browser = await launchChrome(present(findChrome(), "a Chrome install"), {
      window: { width: 1280, height: 1000 },
      env: repo.env,
    })
    const page = await browser.open(`${server.base}/?token=${server.token}#/home`)
    await skipAppTour(page)
    await page.waitFor("document.querySelector('[data-testid=home]')")
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=in-progress]').textContent",
      ),
    ).toContain("answer a batch before opening Home")
    // Nothing is asked of the person: Home has no Needs you at all, and the sidebar, which lists
    // every open task under its project, marks none as waiting for them.
    expect(
      await page.evaluate<boolean>("document.querySelector('[data-testid=needs-you]') === null"),
    ).toBe(true)
    expect(
      await page.evaluate<number>(
        "document.querySelectorAll('[data-testid=sidebar] [data-testid=task-item][data-group=you]').length",
      ),
    ).toBe(0)
    if (process.env.QUALITYLAYER_SHELL_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_SHELL_SHOTS, "fresh-home-after-batch.png"),
        await page.screenshot(),
      )
    expect(page.errors).toEqual([])
  } finally {
    await browser?.close()
    await server?.kill()
    repo.cleanup()
  }
})

test.concurrent("phone App panels follow an immediate batch answer delivered to the real CLI", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  repo.env.CODEX_THREAD_ID = "shell-batch-fixture"
  const start = await repo.run(["task", "start", "verify shell batch navigation", "--app"])
  const slug = String(start.json.task)
  await writePlanBody(repo.repo, slug)
  const questions = [1, 2, 3].map((n) => ({
    id: `shell-q${n}`,
    question: `Question ${n}?`,
    choices: [{ label: "Yes" }, { label: "No" }],
    recommended: 0,
    points: [n],
  }))
  expect(
    (
      await repo.run([
        "question",
        "ask",
        "--batch",
        JSON.stringify({ id: "shell-batch", questions }),
      ])
    ).json.ok,
  ).toBe(true)
  const server = await startCockpit(repo)
  const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
  const id = present(tasks[0], "tasks[0]").id
  expect(
    (await server.json(`/api/tasks/${encodeURIComponent(id)}/interaction/shell/status`)).shell,
  ).toMatchObject({ status: { openItems: 3 } })
  const browser = await launchChrome(present(findChrome(), "a Chrome install"), {
    window: { width: 390, height: 1000 },
  })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}&in=app#/task/${encodeURIComponent(id)}/01-plan.md`,
    )
    await answerHereInstead(page)
    await page.waitFor("document.querySelector('[data-testid=question-batch]')")
    await page.waitFor("document.querySelector('[data-testid=interaction-workspace]')")
    // Widening removes the shell top bar. Narrowing must configure the new bar too.
    await page.viewport(1280, 1000)
    await page.waitFor("document.querySelector('[data-testid=top-bar]') === null")
    await page.viewport(390, 1000)
    await page.waitFor("document.querySelector('[data-testid=top-bar]') !== null")
    expect(
      await page.evaluate<boolean>(
        "document.querySelector('[data-testid=interaction-now] .qbc') !== null",
      ),
    ).toBe(true)
    try {
      await page.waitFor(
        "document.querySelector('[data-testid=top-bar] > b').getBoundingClientRect().width > 100",
        2000,
      )
    } catch (error) {
      console.log(
        "Phone header geometry",
        await page.evaluate(
          "[...document.querySelector('[data-testid=top-bar]').children].map(el=>({tag:el.tagName,text:el.textContent?.trim().slice(0,80),box:el.getBoundingClientRect().toJSON()}))",
        ),
      )
      throw error
    }
    expect(
      await page.evaluate<boolean>(
        "(() => { const title=document.querySelector('[data-testid=top-bar] > b'); const r=title.getBoundingClientRect(); return r.width > 100 && r.left >= 0 && r.right <= innerWidth; })()",
      ),
    ).toBe(true)
    // The current step keeps its inline document; the batch is its single answer owner.
    expect(
      await page.evaluate<boolean>(
        "document.querySelector('[data-testid=document-workspace]')?.dataset.fullSize==='false' && document.querySelectorAll('[data-testid=question-batch]').length===1",
      ),
    ).toBe(true)
    for (const theme of ["light", "dark"]) {
      await page.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)};true`)
      await page.click("[data-testid=batch-read-document]")
      await page.waitFor(
        "document.querySelector('[data-testid=document-workspace]')?.dataset.fullSize==='true' && document.querySelector('[data-testid=document-workspace] [data-testid=doc-reader], [data-testid=document-workspace] [data-testid=step-page]') !== null",
      )
      await page.waitFor(
        "document.querySelector('[data-attention-kind=questions]')?.getBoundingClientRect().height > 0",
      )
      expect(
        await page.evaluate<boolean>(
          "document.querySelector('[data-testid=interaction-workspace] .ir-stage-reader') !== null",
        ),
      ).toBe(true)
      // The Plan step brings the single question owner back from the full document.
      await page.evaluate(
        "(() => {const button=[...document.querySelectorAll('.ir-inline-steps .q-tab')].find(b=>b.textContent.trim()==='Plan');button.setAttribute('data-native-discuss','true');button.scrollIntoView({block:'nearest',behavior:'instant'})})()",
      )
      await page.click("[data-native-discuss]")
      await page.waitFor(
        "document.querySelector('[data-testid=question-batch]')?.getBoundingClientRect().height > 0",
      )
      expect(
        await page.evaluate<boolean>(
          "!(document.querySelector('[data-attention-kind=questions]')?.getBoundingClientRect().height > 0)",
        ),
      ).toBe(true)
      expect(
        await page.evaluate<boolean>(
          "document.querySelector('[data-testid=document-workspace]')?.dataset.fullSize==='false' && document.querySelectorAll('[data-testid=question-batch]').length===1",
        ),
      ).toBe(true)
      if (process.env.QUALITYLAYER_SHELL_SHOTS)
        await Bun.write(
          join(process.env.QUALITYLAYER_SHELL_SHOTS, `shell-plan-390-${theme}.png`),
          await page.screenshot(),
        )
      expect(
        await page.evaluate<boolean>(`(() => {
        const card=document.querySelector('[data-testid=question-batch]').getBoundingClientRect();
        const banner=document.querySelector('[data-testid=attention-banner]')?.getBoundingClientRect();
        const header=banner?.height > 0 ? banner : document.querySelector('.ir-workflow-row').getBoundingClientRect();
        // Answering a terminal-owned batch here puts one status line over the card: that line, not the card, sits under the header/banner.
        const lead=(document.querySelector('[data-testid=answer-here-note]')??document.querySelector('[data-testid=question-batch]')).getBoundingClientRect();
        return card.top < innerHeight/3 && card.top >= header.bottom && lead.top >= header.bottom && lead.top-header.bottom <= 16;
      })()`),
      ).toBe(true)
      expect(
        await page.evaluate<number>(
          "Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)",
        ),
      ).toBe(0)
    }
    await page.evaluate(
      "window.__shellFetch=window.fetch;window.fetch=(url,init)=>{const result=window.__shellFetch(url,init);return String(url).endsWith('/interaction/turn/answer')?result.then(async r=>{await new Promise(resolve=>window.__releaseShellAnswer=resolve);return r}):result};true",
    )
    await page.evaluate("document.querySelector('[data-testid=batch-choice]').click()")
    await page.waitFor("typeof window.__releaseShellAnswer === 'function'")
    await page.evaluate("window.__releaseShellAnswer();true")
    await page.waitFor(
      "Array.from(document.querySelectorAll('[data-sonner-toast]')).some(t=>t.textContent.includes('Answer sent'))",
    )
    const received = await repo.run(["question", "poll"])
    expect(received.json.answered_meanwhile).toMatchObject([{ id: "shell-q1", choice: "Yes" }])
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
