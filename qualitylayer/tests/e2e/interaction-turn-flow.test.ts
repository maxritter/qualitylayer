import { afterAll, expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { planWithDoneMeans, writePlanBody } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { answerHereInstead, selectBatchQuestion } from "../release/person-actions.ts"

// Every test prepares a repository and server of its own, so the three run side by side; the
// file's end stops them all.
const fixtures: { repo: TmpRepo; cockpit: Cockpit | null }[] = []
afterAll(async () => {
  for (const fixture of fixtures.splice(0)) {
    await fixture.cockpit?.kill()
    fixture.repo.cleanup()
  }
})
async function prepareTurnFixture() {
  await ensureBuilt()
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required for release verification")
  const repo = await tmpRepo()
  const owned: { repo: TmpRepo; cockpit: Cockpit | null } = { repo, cockpit: null }
  fixtures.push(owned)
  repo.env.CODEX_THREAD_ID = "turn-fixture"
  const started = await repo.run(["task", "start", "add a --version flag", "--app"])
  const slug = String(started.json.task)
  await writePlanBody(
    repo.repo,
    slug,
    planWithDoneMeans([
      "**The root command prints its version.** It exits 0.",
      "**The version has no v prefix.** Only the number.",
      "**The version is read from package.json.** Nowhere else.",
    ]),
  )
  const batch = {
    id: "version-questions",
    questions: [1, 2, 3].map((n) => ({
      id: `version-q${n}`,
      question:
        n === 1
          ? "Where should the version flag work?"
          : n === 2
            ? "Should the version include a v?"
            : "Where should the version be read?",
      why: "Scripts and people need a stable version string.",
      choices: [{ label: "Use the root command" }, { label: "Use every subcommand" }],
      recommended: 0,
      points: [n],
    })),
  }
  expect((await repo.run(["question", "ask", "--batch", JSON.stringify(batch)])).json.ok).toBe(true)
  const cockpit = await startCockpit(repo)
  owned.cockpit = cockpit
  const tasks = (await cockpit.json("/api/tasks")).tasks as { id: string }[]
  const id = tasks[0]?.id ?? ""
  return { chrome, slug, batch, id, cockpit, repo }
}

test.concurrent("open batch questions fit both widths and themes", async () => {
  const { chrome, id, cockpit } = await prepareTurnFixture()
  for (const width of [1280, 390]) {
    for (const theme of ["light", "dark"]) {
      expect(
        (await cockpit.json("/api/config", { method: "PUT", body: JSON.stringify({ theme }) })).ok,
      ).toBe(true)
      const browser = await launchChrome(chrome, { window: { width, height: 1000 } })
      try {
        const page = await browser.open(
          `${cockpit.base}/?token=${cockpit.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
        )
        await answerHereInstead(page)
        await page.waitFor("document.querySelector('[data-testid=question-batch]')")
        await page.waitFor(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`)
        const measurement = await page.evaluate<{
          width: number
          scroll: number
          framed: boolean
        }>(
          "({ width: innerWidth, scroll: document.documentElement.scrollWidth, framed: getComputedStyle(document.querySelector('[data-testid=question-batch]')).borderTopWidth !== '0px' })",
        )
        expect(measurement.scroll).toBeLessThanOrEqual(measurement.width)
        // No amber frame around the card.
        expect(measurement.framed).toBe(false)
        if (width === 1280) {
          const aligned = await page.evaluate<boolean>(
            "(() => { const row = document.querySelector('[data-testid=batch-doc]'); const card = document.querySelector('[data-testid=question-batch]'); if (!row || !card) return false; const c=row.getBoundingClientRect(), r=card.getBoundingClientRect(); return c.left>=r.left-1 && c.right<=r.right+1; })()",
          )
          expect(aligned).toBe(true)
        }
        if (process.env.QUALITYLAYER_TURN_SHOTS)
          await Bun.write(
            join(process.env.QUALITYLAYER_TURN_SHOTS, `turn-2a-${width}-${theme}.png`),
            await page.screenshot(),
          )
        if (width === 390) {
          const reachable = await page.evaluate<boolean>(
            "(() => { const button = document.querySelector('[data-testid=batch-read-document]'); button.scrollIntoView({block:'center',behavior:'instant'}); const r = button.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2); return r.top >= 0 && r.bottom <= innerHeight && (hit === button || button.contains(hit)); })()",
          )
          expect(reachable).toBe(true)
          if (process.env.QUALITYLAYER_TURN_SHOTS)
            await Bun.write(
              join(process.env.QUALITYLAYER_TURN_SHOTS, `turn-12b-rest-${theme}.png`),
              await page.screenshot(),
            )
        }
        expect(page.errors).toEqual([])
      } finally {
        await browser.close()
      }
    }
  }
})

test.concurrent("browser batch answers reach the CLI, historical Change corrects, Undo reopens, and document comments are answered", async () => {
  const began = Date.now()
  const progress = (step: string) => console.info(`Turn delivery ${Date.now() - began}ms: ${step}`)
  const { chrome, slug, batch, id, cockpit, repo } = await prepareTurnFixture()
  expect(
    (await cockpit.json("/api/config", { method: "PUT", body: JSON.stringify({ theme: "light" }) }))
      .ok,
  ).toBe(true)
  const browser = await launchChrome(chrome, { window: { width: 1280, height: 1000 } })
  progress("fixture ready; starting delivery")
  try {
    const page = await browser.open(
      `${cockpit.base}/?token=${cockpit.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
    )
    await answerHereInstead(page)
    await page.waitFor("document.querySelector('[data-testid=question-batch]')")
    await page.click(".question-composer textarea")
    await page.evaluate(
      "(() => { const field = document.querySelector('.question-composer textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Keep my words after a failed delivery'); field.dispatchEvent(new Event('input',{bubbles:true})); window.__turnFetch = window.fetch; window.fetch = (url, init) => String(url).endsWith('/interaction/turn/answer') ? Promise.resolve(new Response(JSON.stringify({ok:false,error:{code:'bad_args',message:'Fixture refusal'}}),{status:400,headers:{'content-type':'application/json'}})) : window.__turnFetch(url,init); })()",
    )
    await page.evaluate("document.querySelector('.question-composer button[type=submit]').click()")
    await page.waitFor("document.querySelector('.ir-draft-error')")
    expect(
      await page.evaluate<string>("document.querySelector('.question-composer textarea').value"),
    ).toBe("Keep my words after a failed delivery")
    if (process.env.QUALITYLAYER_TURN_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_TURN_SHOTS, "turn-composer-error-1280-light.png"),
        await page.screenshot(),
      )
    await page.evaluate("window.fetch = window.__turnFetch")
    // The draft the questions are about is there to read while they wait.
    await page.click("[data-testid=batch-read-document]")
    await page.waitFor(
      "document.querySelector('[data-full-size=true] [data-testid=doc-reader]')?.textContent.includes('The version has no v prefix')",
    )
    await page.click('[data-testid=reader-bar] button[aria-label="Back to Plan"]')
    await page.waitFor(
      "document.querySelector('[data-testid=question-batch]')?.getBoundingClientRect().height>0",
    )
    await selectBatchQuestion(page, "version-q3")
    await page.waitFor(
      "document.querySelector('[data-testid=batch-question] h3')?.textContent.includes('Where should the version be read')",
    )
    await page.evaluate("document.querySelectorAll('[data-testid=batch-choice]')[1].click()")
    await page.waitFor(
      "document.querySelector('[data-testid=batch-receipt]')?.textContent.includes('Use every subcommand')",
    )
    await page.waitFor(
      `fetch('/api/tasks/${encodeURIComponent(id)}/interaction').then(r => r.json()).then(r => !r.interaction.turn.questions.some(q => q.id === 'version-q3'))`,
    )
    await page.waitFor(
      "[...document.querySelectorAll('[data-sonner-toast] button')].some(button=>button.textContent==='Undo')",
    )
    await page.evaluate(
      "[...document.querySelectorAll('[data-sonner-toast] button')].find(button=>button.textContent==='Undo').setAttribute('data-native-toast-undo','true')",
    )
    await page.click('[data-native-toast-undo="true"]')
    await page.waitFor(
      `fetch('/api/tasks/${encodeURIComponent(id)}/interaction').then(r=>r.json()).then(r=>r.interaction.turn.questions.some(question=>question.id==='version-q3'))`,
    )
    expect((await repo.run(["question", "poll"])).json.answered_meanwhile ?? []).toEqual([])
    await selectBatchQuestion(page, "version-q3")
    await page.evaluate("document.querySelectorAll('[data-testid=batch-choice]')[1].click()")
    await page.waitFor(
      `fetch('/api/tasks/${encodeURIComponent(id)}/interaction').then(r=>r.json()).then(r=>!r.interaction.turn.questions.some(question=>question.id==='version-q3'))`,
    )
    const first = await repo.run(["question", "poll"])
    expect(first.json.answered_meanwhile).toMatchObject([
      { id: "version-q3", choice: "Use every subcommand" },
    ])
    expect(
      (await cockpit.json(`/api/tasks/${encodeURIComponent(id)}/interaction`)).interaction,
    ).toMatchObject({ turn: { questions: [{ id: "version-q1" }, { id: "version-q2" }] } })
    // The current agent folds the received answer into its exact point, then records the action.
    const doc = join(repo.repo, "docs", "plans", slug, "01-plan.md")
    const markdown = await Bun.file(doc).text()
    await Bun.write(
      doc,
      markdown.replace(
        "3. **The version is read from package.json.** Nowhere else.",
        "3. **Every subcommand reads its version from package.json.** Nowhere else.",
      ),
    )
    expect(
      (
        await repo.run([
          "question",
          "reply",
          "version-q3",
          "--text",
          "Updated Done means 3 for every subcommand.",
        ])
      ).json.ok,
    ).toBe(true)
    await page.waitFor(
      "document.querySelector('[data-testid=question-batch] [data-testid=batch-receipt]')?.textContent.includes('Updated Done means 3')",
    )
    // Decided rows are read-only. A historical answer is corrected through the supported path: its
    // answered chip in the batch strip shows the question with its answer, which stands until another is sent.
    await page.evaluate(
      "[...document.querySelectorAll('[data-testid=batch-strip-item]')].find(item=>item.dataset.state==='answered' && item.textContent.trim()==='3').click()",
    )
    await page.waitFor(
      "document.querySelector('[data-testid=batch-question]')?.dataset.questionId==='version-q3' && document.querySelector('[data-testid=batch-choice] .cl-chosen')?.closest('[data-testid=batch-choice]').textContent.includes('Use every subcommand')",
    )
    expect(
      (await cockpit.json(`/api/tasks/${encodeURIComponent(id)}/interaction`)).interaction,
    ).toMatchObject({ turn: { questions: [{ id: "version-q1" }, { id: "version-q2" }] } })
    const corrected = "Use every subcommand, including --help."
    await page.click(".question-composer textarea")
    await page.evaluate(
      `(() => { const field = document.querySelector(".question-composer textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(field,${JSON.stringify(corrected)}); field.dispatchEvent(new Event("input",{bubbles:true})) })()`,
    )
    await page.evaluate("document.querySelector('.question-composer button[type=submit]').click()")
    await page.waitFor(
      `fetch('/api/tasks/${encodeURIComponent(id)}/interaction').then(r=>r.json()).then(r=>r.interaction.turn.answered.some(a=>a.id==='version-q3'&&a.choice===${JSON.stringify(corrected)}))`,
    )
    const correction = await repo.run(["question", "poll"])
    // The agent hears the new answer, and what it was before.
    expect(correction.json.answered_meanwhile).toMatchObject([
      { id: "version-q3", number: 3, choice: corrected },
    ])
    expect(correction.json.changed_answers).toMatchObject([
      {
        number: 3,
        was: "Use every subcommand",
        now: corrected,
      },
    ])
    expect(
      (await cockpit.json(`/api/tasks/${encodeURIComponent(id)}/interaction`)).interaction,
    ).toMatchObject({ turn: { questions: [{ id: "version-q1" }, { id: "version-q2" }] } })
    // Back to the card: the Plan step in the track.
    await page.evaluate(
      "(() => {const button=[...document.querySelectorAll('.ir-inline-steps .q-tab')].find(b=>b.textContent.trim()==='Plan');button.setAttribute('data-return-card','true');button.scrollIntoView({block:'nearest',behavior:'instant'})})()",
    )
    await page.click("[data-return-card]")
    for (let i = 0; i < 2; i++) {
      await page.waitFor("document.querySelector('[data-testid=batch-choice]')")
      const currentId = await page.evaluate<string>(
        "document.querySelector('[data-testid=batch-question]').dataset.questionId",
      )
      await page.evaluate("document.querySelector('[data-testid=batch-choice]').click()")
      await page.waitFor(
        `!document.querySelector('[data-testid=batch-question]') || document.querySelector('[data-testid=batch-question]').dataset.questionId !== ${JSON.stringify(currentId)}`,
      )
      await page.waitFor(
        `fetch('/api/tasks/${encodeURIComponent(id)}/interaction', { headers: { 'x-qualitylayer-token': ${JSON.stringify(cockpit.token)} } }).then(r => r.json()).then(r => !r.interaction.turn.questions.some(q => q.id === ${JSON.stringify(currentId)}))`,
      )
    }
    await page.waitFor("!document.querySelector('[data-testid=question-batch]')")
    await page.evaluate("document.documentElement.dataset.theme = 'light'")
    await page.waitFor(
      "document.querySelector('[data-testid=document-workspace] [data-testid=doc-reader], [data-testid=document-workspace] [data-testid=step-page]')",
    )
    expect(
      await page.evaluate<string>(
        `fetch('/api/tasks/${encodeURIComponent(id)}').then(r=>r.json()).then(r=>String(r.task.openItems))`,
      ),
    ).toBe("0")
    // Re-answering replaced the row: the document's Decided table lists that question once, with
    // the corrected answer.
    const decidedRows = (await Bun.file(doc).text())
      .split("\n")
      .filter((line) => line.includes("Where should the version be read?"))
    expect(decidedRows).toHaveLength(1)
    expect(decidedRows[0]).toContain(corrected)
    // The Plan's page holds those decisions in its Decided with you line, also while the agent writes on.
    const decided = "[data-testid=document-workspace] [data-testid=decided-with-you]"
    await page.waitFor(`document.querySelector('${decided}')`)
    if (!(await page.evaluate<boolean>(`document.querySelector('${decided}').open`)))
      await page.click(`${decided} > summary`)
    await page.waitFor(
      `[...document.querySelectorAll('[data-testid=document-workspace] [data-testid=decided-with-you] .stop-decided-row')].some(row=>row.getBoundingClientRect().height>0 && row.textContent.includes('Where should the version be read?') && row.textContent.includes(${JSON.stringify(corrected)}))`,
    )
    expect(
      await page.evaluate<number>(
        "[...document.querySelectorAll('[data-testid=document-workspace] [data-testid=decided-with-you] .stop-decided-row')].filter(row=>row.textContent.includes('Where should the version be read?')).length",
      ),
    ).toBe(1)
    expect(
      await page.evaluate<string>(
        "[...document.querySelectorAll('[data-testid=document-workspace] [data-testid=decided-with-you] .stop-decided-row')].find(row=>row.textContent.includes('Where should the version be read?')).textContent",
      ),
    ).toContain(corrected)
    if (process.env.QUALITYLAYER_TURN_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_TURN_SHOTS, "turn-empty.json"),
        JSON.stringify(
          await cockpit.json(`/api/tasks/${encodeURIComponent(id)}/interaction`),
          null,
          2,
        ),
      )
    await page.waitFor(
      "!document.querySelector('.ir-turn-pill') && !document.querySelector('[data-testid=question-batch]') && document.querySelector('[data-testid=step-page][data-step=plan]')?.textContent.includes('The Plan opens here when it is ready.')",
    )
    if (process.env.QUALITYLAYER_TURN_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_TURN_SHOTS, "turn-2b-1280-light.png"),
        await page.screenshot(),
      )
    expect(
      (
        await cockpit.json("/api/config", {
          method: "PUT",
          body: JSON.stringify({ theme: "light" }),
        })
      ).ok,
    ).toBe(true)
    // Reload the saved answers before recording the agent's response.
    await page.reload()
    await page.waitFor("document.documentElement.dataset.theme === 'light'")
    await page.waitFor(
      "document.querySelector('[data-testid=document-workspace] [data-testid=doc-reader], [data-testid=document-workspace] [data-testid=step-page]')",
    )
    progress("answered document reloaded; recording agent replies")
    await repo.run(["question", "poll"])
    for (const q of batch.questions)
      expect(
        (
          await repo.run([
            "question",
            "reply",
            q.id,
            "--text",
            `Recorded the answer in Done means ${q.points[0]}.`,
          ])
        ).json.ok,
      ).toBe(true)
    await page.waitFor(
      `fetch('/api/tasks/${encodeURIComponent(id)}/interaction').then(r=>r.json()).then(r=>r.interaction.turn.receipts.some(receipt=>receipt.id.includes(':version-q3:') && receipt.state==='acted' && receipt.reply==='Recorded the answer in Done means 3.'))`,
    )
    progress("agent replies visible; sending document comment")
    expect(
      await page.evaluate<number>(
        "[...document.querySelectorAll('[data-testid=done-means] button')].filter(button=>['Agree','Change','Looks right'].includes(button.textContent.trim())).length",
      ),
    ).toBe(0)
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=doc-reader], [data-testid=step-page]').textContent",
      ),
    ).not.toContain("confirmed")
    expect(
      await page.evaluate<boolean>("!document.querySelector('[data-testid=needs-index]')"),
    ).toBe(true)
    expect(
      await page.evaluate<number>(
        "document.querySelectorAll('[data-testid=done-means-skim]').length",
      ),
    ).toBe(0)
    // The Feedback tab and its composer are gone (a passage marked in the App goes into the agent's
    // session through QuickAsk); a comment the App's route stores still reaches the CLI once.
    await cockpit.api(`/api/tasks/${encodeURIComponent(id)}/comments`, {
      method: "PUT",
      body: JSON.stringify({
        doc: "01-plan.md",
        comments: [
          {
            quote: "The version has no v prefix",
            remark: "Keep Done means 2: the version has no v prefix.",
          },
        ],
      }),
    })
    await page.waitFor(
      `fetch('/api/tasks/${encodeURIComponent(id)}').then(r=>r.json()).then(r=>r.task.comments.some(comment=>comment.remark==='Keep Done means 2: the version has no v prefix.'))`,
    )
    const comments = await repo.run(["comments", "take"])
    const received = (
      comments.json.comments as { id: string; quote: string; remark: string }[]
    ).find((comment) => comment.remark === "Keep Done means 2: the version has no v prefix.")
    expect(received?.quote).toContain("The version has no v prefix")
    if (!received) throw new Error("The CLI did not receive the criterion comment")
    expect(
      (
        await repo.run([
          "comments",
          "resolve",
          received.id,
          "--answer",
          "Kept Done means 2: the version has no v prefix.",
        ])
      ).json.ok,
    ).toBe(true)
    progress("comment resolved by CLI")
    const snapshot = (await cockpit.json(`/api/tasks/${encodeURIComponent(id)}/interaction`))
      .interaction as {
      turn: {
        questions: unknown[]
        items: { kind: string; uncounted?: boolean; blocking: boolean }[]
      }
    }
    expect(snapshot.turn.questions).toEqual([])
    expect(
      snapshot.turn.items
        .filter((item) => item.kind === "done")
        .every((item) => item.uncounted && !item.blocking),
    ).toBe(true)
    if (process.env.QUALITYLAYER_TURN_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_TURN_SHOTS, "turn-criterion-comment-1280-light.png"),
        await page.screenshot(),
      )
    expect(page.errors).toEqual([])
  } finally {
    progress("closing delivery browser")
    await browser.close()
    progress("delivery browser closed")
  }
})

test.concurrent("the answered document fits both widths and themes without question controls", async () => {
  const { chrome, id, cockpit } = await prepareTurnFixture()
  const answering = await launchChrome(chrome, { window: { width: 1280, height: 1000 } })
  try {
    const page = await answering.open(
      `${cockpit.base}/?token=${cockpit.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
    )
    // A terminal-owned batch is a preview until the person answers here, as in the cases above.
    await answerHereInstead(page)
    for (let i = 0; i < 3; i++) {
      await page.waitFor("document.querySelector('[data-testid=batch-choice]')")
      const currentId = await page.evaluate<string>(
        "document.querySelector('[data-testid=batch-question]').dataset.questionId",
      )
      await page.click("[data-testid=batch-choice]")
      await page.waitFor(
        `!document.querySelector('[data-testid=batch-question]') || document.querySelector('[data-testid=batch-question]').dataset.questionId !== ${JSON.stringify(currentId)}`,
      )
      await page.waitFor(
        `fetch('/api/tasks/${encodeURIComponent(id)}/interaction').then(r=>r.json()).then(r=>!r.interaction.turn.questions.some(question=>question.id===${JSON.stringify(currentId)}))`,
      )
    }
    await page.waitFor("!document.querySelector('[data-testid=question-batch]')")
  } finally {
    await answering.close()
  }
  for (const width of [1280, 390]) {
    for (const theme of ["light", "dark"]) {
      expect(
        (await cockpit.json("/api/config", { method: "PUT", body: JSON.stringify({ theme }) })).ok,
      ).toBe(true)
      const browser = await launchChrome(chrome, { window: { width, height: 1000 } })
      try {
        const page = await browser.open(
          `${cockpit.base}/?token=${cockpit.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
        )
        await page.waitFor(
          "document.querySelector('[data-testid=document-workspace] [data-testid=doc-reader], [data-testid=document-workspace] [data-testid=step-page]')",
        )
        await page.waitFor(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`)
        expect(
          await page.evaluate<boolean>(
            "document.documentElement.scrollWidth <= innerWidth && !document.querySelector('[data-testid=question-batch]')",
          ),
        ).toBe(true)
        if (process.env.QUALITYLAYER_TURN_SHOTS)
          await Bun.write(
            join(process.env.QUALITYLAYER_TURN_SHOTS, `turn-2b-${width}-${theme}.png`),
            await page.screenshot(),
          )
        expect(page.errors).toEqual([])
      } finally {
        await browser.close()
      }
    }
  }
})
