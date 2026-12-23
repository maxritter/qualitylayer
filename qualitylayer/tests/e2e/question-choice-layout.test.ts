import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { ensureBuilt } from "../helpers/tmpRepo.ts"

// Real shared components and production CSS, isolated from personal tasks and agents.
test("question recommendations stay above readable labels at every content width", async () => {
  await ensureBuilt()
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required for question-choice geometry")
  const folder = await mkdtemp(join(tmpdir(), "ql-choice-layout-"))
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "../fixtures/browser/question-choice-layout.tsx")],
    outdir: folder,
    target: "browser",
    naming: { entry: "[name].[ext]", chunk: "[name]-[hash].[ext]", asset: "[name]-[hash].[ext]" },
    plugins: [
      {
        name: "inline-css",
        setup(build) {
          build.onResolve({ filter: /\.css\?inline$/ }, (args) => ({
            path: resolve(dirname(args.importer), args.path.replace(/\?inline$/, "")),
            namespace: "inline-css",
          }))
          build.onLoad({ filter: /./, namespace: "inline-css" }, async (args) => ({
            contents: await Bun.file(args.path).text(),
            loader: "text",
          }))
        },
      },
    ],
  })
  if (!built.success) {
    await rm(folder, { recursive: true, force: true })
    throw new AggregateError(built.logs, "Question fixture build failed")
  }
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/fixture.js")
        return new Response(Bun.file(join(folder, "question-choice-layout.js")))
      if (path === "/mermaid.js")
        return new Response(Bun.file(builtUiAssetPath("mermaid.js.bundle")), {
          headers: { "content-type": "text/javascript" },
        })
      if (path === "/app.css")
        return new Response(Bun.file(builtUiAssetPath("app.css.bundle")), {
          headers: { "content-type": "text/css" },
        })
      return new Response(
        '<!doctype html><html lang="en"><head><title>Question choices</title><link rel="stylesheet" href="/app.css"></head><body style="overflow:auto"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
        { headers: { "content-type": "text/html" } },
      )
    },
  })
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  try {
    const page = await browser.open(server.url.origin)
    await page.waitFor("typeof window.setLayoutCase === 'function'")
    let cases = 0
    for (const [viewport, height] of [
      [1440, 900],
      [1024, 720],
    ] as const) {
      await page.viewport(viewport, height)
      for (const theme of ["light", "dark"]) {
        await page.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`)
        for (const width of [360, 480, 560, 760]) {
          for (const surface of ["batch", "focus", "change"]) {
            for (const grade of surface === "change" ? [1] : [1, 2, 3]) {
              for (const count of [1, 2, 3, 4, 5, 6]) {
                for (const multi of surface === "change" ? [false] : [false, true]) {
                  const value = { surface, width, count, grade, multi }
                  await page.evaluate(`window.setLayoutCase(${JSON.stringify(value)});true`)
                  await page.waitFor(
                    `document.querySelector('[data-testid=layout-column]').dataset.case === ${JSON.stringify(JSON.stringify(value))} && document.querySelectorAll('[data-testid=batch-choice],[data-testid=focus-choice],[data-testid=focus-change-choice]').length === ${count}`,
                  )
                  const issues = await page.evaluate<string[]>(`(() => {
                  const choices=[...document.querySelectorAll('[data-testid=batch-choice],[data-testid=focus-choice],[data-testid=focus-change-choice]')];
                  const issues=[];
                  for(const choice of choices){
                    const label=choice.querySelector('.cl-label'), rec=choice.querySelector('.cl-rec');
                    const r=choice.getBoundingClientRect(), l=label.getBoundingClientRect();
                    if(l.width<150)issues.push('label too narrow: '+l.width);
                    if(l.left<r.left||l.right>r.right+1||label.scrollWidth>label.clientWidth+1)issues.push('label escapes its choice');
                    if(rec&&rec.getBoundingClientRect().bottom>l.top+1)issues.push('recommendation shares label line');
                    if(r.width<220&&${surface !== "change"})issues.push('choice column too narrow: '+r.width);
                  }
                  return issues;
                })()`)
                  expect(issues, `${viewport} ${theme} ${JSON.stringify(value)}`).toEqual([])
                  cases++
                }
              }
            }
          }
        }
      }
    }
    // One column at every width: the rows share one left edge and width. An open row puts its diagram
    // under the facts at every width, so a short list of facts never leaves a hole beside it.
    for (const width of [360, 480, 560, 760]) {
      await page.evaluate(
        `window.setLayoutCase({surface:'batch',width:${width},count:3,grade:3,multi:false,diagrams:true});true`,
      )
      await page.waitFor("document.querySelector('.cl-row.open .cl-dg .mermaid-body svg')", 15000)
      // The drawing's width is measured once it is drawn, and the row settles a moment after.
      await Bun.sleep(300)
      const shape = await page.evaluate<{
        column: boolean
        under: boolean
        height: number
        stops: string[]
      }>(`(() => {
        const rows = [...document.querySelectorAll('[data-testid=batch-choice]')].map(r => r.getBoundingClientRect());
        const facts = document.querySelector('.cl-row.open .cl-facts').getBoundingClientRect();
        const dg = document.querySelector('.cl-row.open .cl-dg').getBoundingClientRect();
        const enlarge = document.querySelectorAll('.cl-row.open .cl-dg button[aria-label="Enlarge the diagram"]').length;
        return {
          column: rows.every(r => Math.abs(r.left - rows[0].left) < 1 && Math.abs(r.width - rows[0].width) < 1) && enlarge === 1,
          under: dg.top >= facts.bottom - 1 && Math.abs(dg.left - facts.left) < 1,
          height: Math.round(dg.height),
          stops: [...document.querySelectorAll('.cl-row.open .cl-dg :is(a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]))')].map(e => e.getAttribute('aria-label') || e.tagName),
        };
      })()`)
      expect(shape.column, `${width}: one column, one Enlarge`).toBe(true)
      // The frame follows the drawing up to 240 px and its two 1 px borders (MermaidBlock), and Enlarge
      // is the one keyboard stop in it.
      expect(shape.height, `${width}: thumbnail frame height`).toBeLessThanOrEqual(242)
      expect(shape.stops, `${width}: tab stops in the thumbnail`).toEqual(["Enlarge the diagram"])
      expect(shape.under, `${width}: diagram under the facts`).toBe(true)
    }
    await page.evaluate(
      "window.setLayoutCase({surface:'focus',width:360,count:6,grade:2,multi:true,disabled:true});true",
    )
    await page.waitFor(
      "document.querySelectorAll('[data-testid=focus-choice] input:disabled').length===6",
    )
    await page.evaluate(
      await Bun.file(resolve(import.meta.dir, "../../node_modules/axe-core/axe.min.js")).text(),
    )
    for (const surface of ["batch", "focus", "change"])
      for (const theme of ["light", "dark"]) {
        await page.evaluate(
          `document.documentElement.dataset.theme='${theme}';window.setLayoutCase({surface:'${surface}',width:360,count:6,grade:2,multi:true,disabled:true});true`,
        )
        await page.waitFor(
          `JSON.parse(document.querySelector('[data-testid=layout-column]').dataset.case).surface==='${surface}'`,
        )
        // A theme flip runs the buttons' 120 ms colour transition; axe reads the colours it settles on.
        await page.waitFor("document.getAnimations().length===0")
        const violations = await page.evaluate<{ id: string; impact: string }[]>(
          "(async()=>{const result=await axe.run(document.querySelector('main'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});return result.violations.map(({id,impact})=>({id,impact}));})()",
        )
        expect(violations, `${surface} ${theme}`).toEqual([])
      }
    // The open disclosure rows, their facts and diagram thumbnail pass axe in both themes.
    for (const theme of ["light", "dark"])
      for (const width of [360, 760]) {
        await page.evaluate(
          `document.documentElement.dataset.theme='${theme}';window.setLayoutCase({surface:'batch',width:${width},count:3,grade:3,multi:false,diagrams:true});true`,
        )
        await page.waitFor("document.querySelector('.cl-row.open .cl-dg .mermaid-body svg')", 15000)
        // The drawing's width is measured once it is drawn, and the row settles a moment after.
        await Bun.sleep(300)
        await page.evaluate(
          "document.querySelectorAll('[data-testid=batch-choice-head][aria-expanded=false]').forEach(button => button.click());true",
        )
        await page.waitFor("document.getAnimations().length===0")
        const violations = await page.evaluate<{ id: string; impact: string }[]>(
          "(async()=>{const result=await axe.run(document.querySelector('main'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});return result.violations.map(({id,impact})=>({id,impact}));})()",
        )
        expect(violations, `open rows ${theme} ${width}`).toEqual([])
      }
    await page.evaluate(
      "window.sent=null;window.setLayoutCase({surface:'batch',width:560,count:4,grade:2,multi:true});true",
    )
    await page.waitFor("document.querySelectorAll('input[type=checkbox]').length===4")
    await page.click("[data-testid=batch-choice]")
    expect(
      await page.evaluate<boolean>("document.querySelector('input[type=checkbox]').checked"),
    ).toBe(true)
    await page.press(" ")
    expect(
      await page.evaluate<boolean>("document.querySelector('input[type=checkbox]').checked"),
    ).toBe(false)
    await page.press(" ")
    await page.click("[data-testid=batch-multi-send]")
    await page.waitFor("window.sent?.choices?.length===1")
    expect(await page.evaluate<number[]>("window.sent.choices")).toEqual([0])
    const evidence = process.env.QUALITYLAYER_QUESTION_EVIDENCE
    if (evidence) {
      await mkdir(evidence, { recursive: true })
      for (const theme of ["light", "dark"])
        for (const width of [360, 560, 760]) {
          await page.evaluate(
            `document.documentElement.dataset.theme='${theme}';window.setLayoutCase({surface:'batch',width:${width},count:4,grade:2,multi:true});true`,
          )
          await page.waitFor("document.querySelectorAll('[data-testid=batch-choice]').length===4")
          await Bun.write(
            join(evidence, `questions-${theme}-${width}.png`),
            await page.screenshot(),
          )
        }
      await Bun.write(join(evidence, "geometry.json"), JSON.stringify({ cases }, null, 2))
      for (const surface of ["focus", "change"])
        for (const theme of ["light", "dark"]) {
          await page.evaluate(
            `document.documentElement.dataset.theme='${theme}';window.setLayoutCase({surface:'${surface}',width:560,count:4,grade:2,multi:true});true`,
          )
          await page.waitFor(
            `JSON.parse(document.querySelector('[data-testid=layout-column]').dataset.case).surface==='${surface}'`,
          )
          await page.evaluate("window.scrollTo(0,0);true")
          await Bun.write(
            join(evidence, `questions-${surface}-${theme}-560.png`),
            await page.screenshot(),
          )
        }
    }
  } finally {
    await browser.close()
    server.stop(true)
    await rm(folder, { recursive: true, force: true })
  }
})
