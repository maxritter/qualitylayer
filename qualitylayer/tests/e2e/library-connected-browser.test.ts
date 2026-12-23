import { expect, test } from "bun:test"
import { mkdir, readdir } from "node:fs/promises"
import { join } from "node:path"
import { findChrome, launchChrome, type Page } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome()
const pageOf = (title: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="A reusable navigation artifact"><meta name="viewport" content="width=1280"><link rel="stylesheet" href="style.css"></head><body><h1>${title}</h1></body></html>`

/**
 * A repository, 40 artifacts and an App of its own for each width and theme: they rename, archive,
 * delete and restore the same artifact, so they cannot share one, and they run side by side.
 */
async function library(): Promise<{ repo: TmpRepo; cockpit: Cockpit; project: string }> {
  if (!chrome) throw new Error("Connected Library qualification requires the managed browser")
  await ensureBuilt()
  const repo = await tmpRepo()
  repo.env.QUALITYLAYER_CHROME = chrome
  const task = await repo.run(["task", "start", "qualify the connected Library"])
  expect(task.code).toBe(0)
  await mkdir(join(repo.repo, "app"), { recursive: true })
  await Bun.write(join(repo.repo, "app/index.html"), pageOf("Navigation"))
  await Bun.write(
    join(repo.repo, "app/style.css"),
    "body{font:16px system-ui;color:#171717;background:#fff;padding:32px}",
  )
  for (let i = 0; i < 40; i++) {
    const name = i === 0 ? "navigation" : `sample-${i}`
    const folder = join(repo.repo, ".qualitylayer/artifacts", name)
    await mkdir(folder, { recursive: true })
    await Bun.write(
      join(folder, "artifact.json"),
      JSON.stringify({
        v: 1,
        title: i === 0 ? "Navigation" : `Sample ${i}`,
        purpose: i === 0 ? "Reusable app navigation" : "Reusable widget",
        ...(i === 0 ? { source: "app" } : {}),
        entry: "index.html",
      }),
    )
    if (i > 0) {
      await Bun.write(join(folder, "index.html"), pageOf(`Sample ${i}`))
      await Bun.write(join(folder, "style.css"), "body{font:16px system-ui}")
    }
  }
  const cockpit = await startCockpit(repo)
  const projects = (await cockpit.json("/api/projects")).projects as { id: string }[]
  const project = projects[0]?.id ?? ""
  expect(project).not.toBe("")
  return { repo, cockpit, project }
}

async function artifactAction(
  page: Page,
  trigger: string,
  text: "Rename…" | "Archive" | "Restore to the Library" | "Delete…",
) {
  const directLabel = {
    "Rename…": "Rename",
    Archive: "Archive",
    "Restore to the Library": "Restore",
    "Delete…": "Delete",
  }[text]
  const direct = `[data-testid=artifact-header] .lib-toolbar-actions button[aria-label=${JSON.stringify(directLabel)}]`
  await page.click(trigger)
  await page.waitFor("document.querySelector('[role=menu]')")
  await page.waitFor(`(() => {
    const item=[...document.querySelectorAll('[role=menuitem]')].find(n=>n.textContent.trim()===${JSON.stringify(text)});
    const button=document.querySelector(${JSON.stringify(direct)});
    return Boolean(item || (button && !button.disabled && button.getBoundingClientRect().width>0));
  })()`)
  const selector = await page.evaluate<string | null>(`(() => {
    const node=[...document.querySelectorAll('[role=menuitem]')].find(n=>n.textContent.trim()===${JSON.stringify(text)});
    if(!node) return null;
    return '[role=menu] > :nth-child('+([...node.parentElement.children].indexOf(node)+1)+')';
  })()`)
  if (selector) await page.click(selector)
  else {
    await page.press("Escape")
    await page.waitFor("document.querySelector('[role=menu]')===null")
    await page.click(direct)
  }
}

for (const width of [1440, 1024])
  for (const theme of ["light", "dark"]) {
    test.concurrent(`real Library at ${width}px ${theme}: bounded rows, retained navigation, rename, archive, delete and restore`, async () => {
      const { repo, cockpit, project } = await library()
      const browser = await launchChrome(chrome as string, {
        window: { width, height: width === 1024 ? 720 : 900 },
      })
      const title = `Navigation ${width} ${theme}`
      const phases: { at: number; name: string }[] = []
      const phase = (name: string) => phases.push({ at: Date.now(), name })
      try {
        const page = await browser.open(`${cockpit.base}/?token=${cockpit.token}&in=app#/artifacts`)
        await page.waitFor("document.querySelector('[data-testid=library-row]')")
        const themeButton = theme === "dark" ? "Dark theme" : "Light theme"
        if (
          await page.evaluate<boolean>(
            `Boolean(document.querySelector('[aria-label=${JSON.stringify(themeButton)}]'))`,
          )
        )
          await page.click(`[aria-label=${JSON.stringify(themeButton)}]`)
        expect(
          await page.evaluate<number>(
            "document.querySelectorAll('[data-testid=library-row]').length",
          ),
        ).toBe(8)
        await page.type('[aria-label="Find an artifact"]', "Navigation", { replace: true })
        await page.waitFor("document.querySelectorAll('[data-testid=library-row]').length===1")
        phase("open artifact")
        await page.click('.lib-title[data-lib$=":navigation"]')
        await page.waitFor("document.querySelector('[data-testid=artifact-actions]')")
        phase("rename")
        await artifactAction(page, "[data-testid=artifact-actions]", "Rename…")
        await page.waitFor("document.querySelector('[data-testid=library-rename]')")
        await page.type("[data-testid=library-rename] .ds-field:first-of-type input", title, {
          replace: true,
        })
        await page.click("[data-testid=library-rename] button[type=submit]")
        await page.waitFor("document.querySelector('[data-testid=library-rename]')===null")
        // The dialog closes when the server has saved; the page acts on the revision it last read, so
        // the next action waits until the page shows the renamed artifact (the revision it saved).
        await page.waitFor(
          `document.querySelector('[data-testid=artifact-name]')?.textContent===${JSON.stringify(title)}`,
        )
        const metadata = await Bun.file(
          join(repo.repo, ".qualitylayer/artifacts/navigation/artifact.json"),
        ).json()
        expect(metadata.title).toBe(title)
        expect(metadata.source).toBe("app")
        phase("archive")
        await artifactAction(page, "[data-testid=artifact-actions]", "Archive")
        await page.waitFor("document.querySelector('[data-testid=artifact-archived]')")
        expect(
          (
            await Bun.file(
              join(repo.repo, ".qualitylayer/artifacts/navigation/artifact.json"),
            ).json()
          ).archivedAt,
        ).toBeGreaterThan(0)
        phase("restore archived")
        await artifactAction(page, "[data-testid=artifact-actions]", "Restore to the Library")
        await page.waitFor("document.querySelector('[data-testid=artifact-archived]')===null")
        phase("delete")
        await artifactAction(page, "[data-testid=artifact-actions]", "Delete…")
        await page.waitFor("document.querySelector('[data-testid=library-delete]')")
        expect(
          await page.evaluate<string>(
            "document.querySelector('[data-testid=library-delete]').textContent",
          ),
        ).toContain("No files are removed")
        await page.click("[data-testid=library-delete] button.danger")
        await page.waitFor("document.querySelector('[data-testid=artifact-deleted]')")
        expect(await Bun.file(join(repo.repo, "app/index.html")).text()).toContain("Navigation")
        await page.click("[data-testid=artifact-deleted] .lib-acts button:last-child")
        await page.waitFor("document.querySelector('[data-testid=artifacts-page]')")
        await page.click('[aria-label="Show"] button:last-child')
        await page.waitFor("document.querySelector('[data-testid=recently-deleted]')")
        if (
          await page.evaluate<boolean>(
            "document.querySelector('[data-testid=recently-deleted] button[aria-expanded]')?.getAttribute('aria-expanded')==='false'",
          )
        )
          await page.click('[data-testid="recently-deleted"] button[aria-expanded="false"]')
        await page.waitFor("document.querySelector('[data-testid=deleted-row]')")
        expect(
          await page.evaluate<string>(
            "document.querySelector('[data-testid=deleted-row]').textContent",
          ),
        ).toContain(title)
        await page.click("[data-testid=deleted-row] .lib-title")
        await page.waitFor("document.querySelector('[data-testid=artifact-deleted]')")
        const restore = await page.evaluate<string>(`(() => {
        const box=document.querySelector('[data-testid=artifact-deleted]');
        const button=[...box.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith('Restore “'));
        if(!button) throw new Error('Deleted viewer must expose Restore');
        return '[data-testid=artifact-deleted] .lib-acts > :nth-child('+([...button.parentElement.children].indexOf(button)+1)+')';
      })()`)
        phase("restore deleted")
        await page.click(restore)
        await page.waitFor("document.querySelector('[data-testid=artifact-page]')")
        await page.waitFor("document.querySelector('iframe.dg-frame')")
        expect(
          (
            await Bun.file(
              join(repo.repo, ".qualitylayer/artifacts/navigation/artifact.json"),
            ).json()
          ).deletedAt,
        ).toBeUndefined()
        // In a small window the back arrow stands for the Artifacts link.
        const back = `[data-testid=artifact-header] button.${width === 1024 ? "back" : "ds-crumb-link"}`
        await page.waitFor(`document.querySelector(${JSON.stringify(back)})?.offsetWidth>0`)
        await page.click(back)
        await page.waitFor("document.querySelector('[data-testid=artifacts-page]')")
        await page.waitFor(
          "document.activeElement === document.querySelector('.lib-views button[aria-pressed=\"true\"]')",
        )
        expect(await page.evaluate<string>("document.activeElement?.textContent.trim()")).toMatch(
          /^Archived/,
        )
        await page.click(".lib-views button:first-child")
        await page.waitFor(
          "document.activeElement === document.querySelector('.lib-views button:first-child[aria-pressed=\"true\"]')",
        )
        expect(
          await page.evaluate<string>(
            "document.querySelector('[aria-label=\"Find an artifact\"]').value",
          ),
        ).toBe("Navigation")
        expect(await page.evaluate<string>("document.activeElement?.textContent.trim()")).toBe(
          "Active",
        )
        expect(
          await page.evaluate<boolean>(
            `Boolean(document.querySelector('.lib-title[data-lib="${project}:navigation"]'))`,
          ),
        ).toBe(true)
        expect(
          await page.evaluate<number>("document.documentElement.scrollWidth-innerWidth"),
        ).toBeLessThanOrEqual(1)
        if (process.env.QUALITYLAYER_DOCS_SHOTS)
          await Bun.write(
            `${process.env.QUALITYLAYER_DOCS_SHOTS}/library-real-${width}-${theme}.png`,
            await page.screenshot(),
          )
        if (page.errors.length)
          console.error(
            "Library errors:",
            page.errorEvents.map((event) => ({
              text: event.text.slice(0, 180),
              path: event.url?.startsWith("http") ? new URL(event.url).pathname : undefined,
              phase: phases.findLast((phase) => phase.at <= event.at)?.name,
            })),
          )
        expect(page.errors).toEqual([])
      } finally {
        await browser.close()
        // The App draws card pictures in a Chrome of its own, in a profile folder under the temporary
        // folder, and removes it when the batch ends: stopping the App mid-batch left both behind.
        for (let tries = 0, quiet = 0; tries < 120 && quiet < 4; tries++) {
          const names = await readdir(repo.root).catch(() => [] as string[])
          quiet = names.some((name) => name.startsWith("ql-artifact-chrome-")) ? 0 : quiet + 1
          await Bun.sleep(250)
        }
        await cockpit.kill()
        repo.cleanup()
      }
    }, 120_000)
  }
