// The App Model's coverage demo links: does each built page's `demo` URL open its own state?
//
//   duplicate   two built pages name one URL, so one of them is never shown (a page that cannot be
//               told apart by a URL names `open=` steps or says why it has none: demo null)
//   moment      `?moment=<id>` is not a moment the demo has (it would open the default state)
//   step route  `#/step/<task>/<step>` is the Slack DM route for a shared task, not a step of the
//               person's own task (that is `#/task/<id>` with `?open=text:<Step>`)
//
// The current fixture directory must open every production demo moment.

import { APP_MODEL, readCoverages } from "./app-coverage.ts"
import type { Finding } from "./finding.ts"
import type { Tree } from "./tree.ts"

const DEMO_MOMENTS = "qualitylayer/src/ui/demo/task/moments.ts"
const CURRENT_MODEL = `${APP_MODEL}current-demo.html`

const error = (id: string, message: string, fix: string): Finding => ({
  model: "app",
  level: "error",
  id,
  message,
  fix,
})

/** The ids the demo's `MOMENT_IDS` list names. */
export function demoMoments(source: string | undefined): string[] {
  const list = /MOMENT_IDS = \[([\s\S]*?)\] as const/.exec(source ?? "")?.[1] ?? ""
  return [...list.matchAll(/^\s*"([a-z0-9-]+)",?\s*$/gm)].map((match) => match[1] as string)
}

function linkedMoments(source: string) {
  return [...source.matchAll(/<a\s[^>]*>/g)].flatMap(([tag]) => {
    const id = /\bdata-demo-moment="([^"]+)"/.exec(tag)?.[1]
    return id === undefined
      ? []
      : [{ id, href: /\bhref="([^"]+)"/.exec(tag)?.[1]?.replaceAll("&amp;", "&") }]
  })
}

const restoreFixtureLink = `restore the exact fixture link in ${CURRENT_MODEL}`

function checkCurrentMomentLinks(html: string, known: ReadonlySet<string>): Finding[] {
  const findings: Finding[] = []
  const current = new Set<string>()
  for (const { id, href } of linkedMoments(html)) {
    if (!known.has(id) || current.has(id) || href !== `#moment-${id}`) {
      findings.push(
        error(
          `app/current-demo-route/${id}`,
          `Invalid or duplicate current demo link for "${id}"`,
          restoreFixtureLink,
        ),
      )
    } else current.add(id)
  }
  for (const id of known) {
    if (!current.has(id))
      findings.push(
        error(
          `app/missing-current-demo-route/${id}`,
          `The model cannot open current demo moment "${id}"`,
          restoreFixtureLink,
        ),
      )
  }
  return findings
}

export function checkDemoUrls(tree: Tree): Finding[] {
  // A built page of the App Model or of the Workflow model opens its own demo state.
  const entries = readCoverages(tree).flatMap(({ coverage }) => Object.entries(coverage.pages))
  const findings: Finding[] = []
  const known = new Set(demoMoments(tree.read(DEMO_MOMENTS)))
  const byUrl = new Map<string, string[]>()
  for (const [page, entry] of entries) {
    if (entry.status !== "built" || typeof entry.demo !== "string") continue
    byUrl.set(entry.demo, [...(byUrl.get(entry.demo) ?? []), page])
    const moment = /[?&]moment=([^&#]+)/.exec(entry.demo)?.[1]
    if (moment && known.size > 0 && !known.has(moment))
      findings.push(
        error(
          `app/demo-moment/${page}`,
          `${page}: demo opens moment "${moment}", which the demo does not have`,
          `use one of the moments in ${DEMO_MOMENTS}, or open the state with ?open= steps`,
        ),
      )
    if (/#\/step\//.test(entry.demo))
      findings.push(
        error(
          `app/demo-step-route/${page}`,
          `${page}: demo uses #/step/…, the route of a step another person shared (it lands on "Not shared")`,
          `use #/task/<id> and open the step with ?open=text:<Step>`,
        ),
      )
  }
  for (const [url, pages] of byUrl)
    if (pages.length > 1)
      findings.push(
        error(
          `app/demo-duplicate/${pages.join("+")}`,
          `${pages.join(", ")} all open ${url}, so only one of them is shown`,
          `give each page the URL (with ?open= steps) that opens its own state, or set demo to null and say why in its note`,
        ),
      )
  if (known.size > 0)
    findings.push(...checkCurrentMomentLinks(tree.read(CURRENT_MODEL) ?? "", known))
  return findings
}
