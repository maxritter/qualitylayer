// `qualitylayer artifact check` and `--render` runtime check.

import { basename, relative } from "node:path"
import { artifactMeta } from "../../core/artifact/format.ts"
import { missingTargets } from "../../core/artifact/missing-targets.ts"
import { pageSections, plainArtifactCheck } from "../../core/artifact/plain-check.ts"
import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import { quotedBlock } from "../../core/quoted.ts"
import { isReceivedAt } from "../../core/share/received.ts"
import { stopOfFile } from "../../core/stop/stops.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { declaresViews } from "../../server/export-views.ts"
import { findChrome, NO_CHROME } from "../../server/render.ts"
import { blankWords } from "./artifact-blank.ts"
import { cutFindings, unseenWords } from "./artifact-cuts.ts"
import { designCheck, isDesign } from "./artifact-design.ts"
import {
  type ArtifactFlags,
  badArgs,
  checkedFile,
  type Located,
  locateArtifact,
  pagesToCheck,
  type Where,
} from "./artifact-shared.ts"
import { saveSheets, shotCommand } from "./artifact-sheet.ts"
import { drawViews, matrixViews } from "./artifact-shot.ts"
import { codeFindings, drawnPage, pictureFindings, taskOfHome } from "./artifact-stop-page.ts"

const NOT_SEEN =
  "Nothing can draw it here, so no picture is due. Read its source once against what it has to show, and go on; where you report on it, say that nobody saw it drawn."

/** Chrome is here and did not draw: a sandbox often stops it, and asking gets the picture after all. */
const NOT_DRAWN =
  "Chrome is installed, but could not draw the page; the reason is in `notes`. If your sandbox stopped it, ask your harness for permission and run this command again. Where that is not possible, read the source once against what the page has to show, go on, and say where you report on it that nobody saw it drawn."

type Source = { findings: { rule: string; message: string }[]; notes?: string[] }

/** The source check where no browser draws the page: every follow-up that needs one is left out. */
function undrawn<S extends Source>(source: S, next = NOT_SEEN) {
  const { then_do: _render, ...checked } = source as S & { then_do?: string }
  return { ...checked, next }
}

/** What `artifact check --render` looks at. */
type Looked = {
  at: Where
  home: ArtifactHome
  entry: ArtifactFile
  /** The page the person reads at a stop; null for any other artifact. */
  stopPage: string | null
}

/** `artifact check --render`: the source check, then every view in one picture; what the page raised is a finding. */
async function renderCheck<S extends Source>(
  ctx: Ctx,
  html: string,
  source: S,
  { stopPage, ...of }: Looked,
) {
  const chrome = findChrome((n) => ctx.env.get(n))
  const unrendered = (reason: string, next?: string) => ({
    ...undrawn(source, next),
    notes: [...(source.notes ?? []), `Not rendered, so runtime errors are unchecked: ${reason}`],
  })
  if (chrome === null) return unrendered(NO_CHROME)
  const views =
    stopPage === null
      ? matrixViews(artifactMeta(html).width ?? 1280, html)
      : matrixViews(STOP_WIDTH, html, stopPage)
  let drawn: Awaited<ReturnType<typeof drawViews>>
  let sheets: string[]
  // The page as it drew itself: a page that builds its sections with JavaScript lists them here.
  let rendered: string | undefined
  try {
    drawn = await drawViews(
      chrome,
      html,
      views,
      { probeResponsive: true, probeBlank: true, probeCuts: true },
      (drawnHtml) => {
        rendered = drawnHtml
      },
    )
    // The findings stand without the picture.
    sheets = await saveSheets(ctx, chrome, of, drawn).catch(() => [])
  } catch (cause) {
    return unrendered(cause instanceof Error ? cause.message : String(cause), NOT_DRAWN)
  }
  const renderIssues = [
    ...collectRenderFindings(drawn),
    ...cutFindings(drawn),
    ...(stopPage !== null && drawn.some((view) => view.staysLight) ? [STAYS_LIGHT] : []),
    ...(rendered === undefined ? [] : missingTargets(rendered)),
  ]
  const findings = [...source.findings, ...renderIssues]
  const shot = shotCommand(of.entry)
  const sides = declaresViews(html)
    ? ` It shows each switch as the page opens; \`${shot} --views\` shows every side.`
    : ""
  const look =
    sheets.length === 0
      ? `Look at it with \`${shot} --matrix\`.${sides}`
      : `Look at \`pictures\`: the whole page in both themes and widths, scaled down. For small text, \`${shot} --section <id>\` draws one part at full size.${sides}`
  const next = [
    findings.length > 0 ? "Correct the findings. " : "",
    look,
    ...[unseenWords(drawn)].filter(Boolean).map((words) => ` ${words}`),
  ].join("")
  // The source check's follow-up asks for the render that just happened.
  const {
    then_do: _render,
    sections: _sections,
    ...checked
  } = source as S & {
    then_do?: string
    sections?: unknown
  }
  return {
    ...checked,
    ...(stopPage === null && rendered !== undefined ? { sections: pageSections(rendered) } : {}),
    valid: findings.length === 0,
    findings,
    ...(sheets.length === 0 ? {} : { pictures: sheets }),
    next,
  }
}

/** Of a stop's page the agent needs the verdict and the picture: it knows what it drew, and where. */
const verdictOf = (checked: object) =>
  Object.fromEntries(
    Object.entries(checked).filter(([key]) =>
      ["valid", "findings", "notes", "pictures", "next"].includes(key),
    ),
  )

/** A stop's page is read at up to this width; beside the agent it is the narrow one. */
const STOP_WIDTH = 1200

const STAYS_LIGHT = {
  rule: "dark-theme",
  message:
    'The page does not follow the dark theme: there it stays light, and the App shows it as a light card. Use the --ql- variables it started with for its ground and text, or give your own colours a dark value under :root[data-theme="dark"].',
}

function collectRenderFindings(drawn: Awaited<ReturnType<typeof drawViews>>) {
  const findings: { rule: string; message: string }[] = []
  for (const each of drawn) {
    const where = `${each.width}px ${each.theme}`
    if (each.png instanceof Error)
      findings.push({ rule: "render-failed", message: `${where}: ${each.png.message}` })
    for (const error of each.errors)
      findings.push({ rule: "runtime-error", message: `${where}: ${error}` })
    for (const url of each.blocked)
      findings.push({
        rule: "blocked-request",
        message: url.startsWith("file://")
          ? `${where}: ${url} was blocked; folder artifacts pack only statically referenced assets into the page — reference it in static HTML/CSS or inline it as a data: URL`
          : `${where}: ${url} was blocked; the page may load nothing from the network, so embed it`,
      })
    if (each.blank !== undefined)
      findings.push({ rule: "blank-page", message: `${where}: ${blankWords(each)}` })
    if (each.unresponsive)
      findings.push({
        rule: "unresponsive-page",
        message: `${where}: the page stopped answering within 2 s of its picture, so the viewer cannot scroll it and it keeps a CPU core busy; a script is probably reacting to its own changes, so make it run once per element and stop observing while it writes`,
      })
  }
  return findings
}

/** `artifact check` alone: its follow-up asks for a render only where a browser is. */
const sourceCheck = <S extends Source>(ctx: Ctx, source: S) =>
  findChrome((n) => ctx.env.get(n)) === null ? undrawn(source) : source

async function checkDesign(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  entry: ArtifactFile,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  if (flags.page !== undefined)
    return badArgs(`${entry.name} is a structured design; it has screens, not pages`)
  const checked = await designCheck(entry)
  if (!checked.ok) return checked
  const { html, source } = checked.data
  const about = {
    scope: home.scope,
    file: relative(at.repo.root, entry.path),
    path: entry.path,
  }
  return ok({
    ...about,
    ...(flags.render === true
      ? await renderCheck(ctx, html, source, { at, home, entry, stopPage: null })
      : sourceCheck(ctx, source)),
  })
}

/** The names of the parts of someone else's page are their words. */
const withTheirSections = <T extends { sections?: unknown }>(result: T) =>
  result.sections === undefined
    ? result
    : { ...result, sections: quotedBlock(JSON.stringify(result.sections)) }

/** One page's check; `stop` where it drew the page the person reads at a stop. */
async function checkPage(
  ctx: Ctx,
  at: Where,
  { name, flags }: { name: string; flags: ArtifactFlags },
  { home, entry: artifact, lasting }: Located,
  entry: ArtifactFile,
) {
  const root = home.root ?? at.repo.root
  const registered = lasting !== undefined
  const checked = await plainArtifactCheck(ctx, root, entry, artifact.name, registered, flags)
  if (!checked.ok) return checked
  const { html, packing } = checked.data
  const task = taskOfHome(at, home)
  const findings = [
    ...checked.data.source.findings,
    ...(await pictureFindings(ctx, task, html)),
    ...(await codeFindings(ctx, task, html)),
  ]
  const source = {
    ...checked.data.source,
    findings,
    valid: findings.length === 0,
    packing,
    scope: home.scope,
    file: checkedFile(lasting, entry),
    path: entry.path,
    page: basename(entry.path),
  }
  if (flags.render !== true) return ok({ stop: false, result: sourceCheck(ctx, source) })
  const stop = task !== null && (await stopOfFile(ctx, task, entry.file)) !== null
  const drawn = await drawnPage(ctx, task, entry, html)
  const asked = { ...source, findings: [...findings, ...drawn.findings] }
  const looked = { at, home, entry, stopPage: stop ? name : null }
  return ok({ stop, result: await renderCheck(ctx, drawn.html, asked, looked) })
}

export async function checkArtifactCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  const { home, entry } = found.data
  if (isDesign(entry)) return checkDesign(ctx, at, home, entry, flags)
  const selected = await pagesToCheck(at, found.data, flags.page)
  if (!selected.ok) return selected
  const results = []
  for (const page of selected.data) {
    const checked = await checkPage(ctx, at, { name, flags }, found.data, page)
    if (!checked.ok || checked.data.stop)
      return checked.ok ? ok(verdictOf(checked.data.result)) : checked
    results.push(checked.data.result)
  }
  const told = (await isReceivedAt(ctx, entry.path)) ? results.map(withTheirSections) : results
  // Several changed pages: one verdict, each finding with its page, each page's own result below.
  return ok(
    told.length === 1
      ? told[0]
      : {
          scope: home.scope,
          valid: results.every((each) => each.valid),
          findings: results.flatMap((each) =>
            each.findings.map((finding) => ({ page: each.page, ...finding })),
          ),
          pages: told,
        },
  )
}
