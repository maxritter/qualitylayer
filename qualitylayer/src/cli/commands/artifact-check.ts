// `qualitylayer artifact check` and `--render` runtime check.

import { basename, relative } from "node:path"
import { artifactMeta } from "../../core/artifact/format.ts"
import { missingTargets } from "../../core/artifact/missing-targets.ts"
import { pageSections, plainArtifactCheck } from "../../core/artifact/plain-check.ts"
import type { ArtifactFile } from "../../core/artifact/store.ts"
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
  locateArtifact,
  pagesToCheck,
  type Where,
} from "./artifact-shared.ts"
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

/** `artifact check --render`: the source check, then the matrix; what the page raised is a finding. */
async function renderCheck<S extends Source>(
  ctx: Ctx,
  html: string,
  source: S,
  /** The name of a stop's page, which the person reads inside the App; null for any other artifact. */
  stopPage: string | null,
) {
  const chrome = findChrome((n) => ctx.env.get(n))
  const unrendered = (reason: string, next?: string) => ({
    ...undrawn(source, next),
    notes: [...(source.notes ?? []), `Not rendered, so runtime errors are unchecked: ${reason}`],
  })
  if (chrome === null) return unrendered(NO_CHROME)
  let drawn: Awaited<ReturnType<typeof drawViews>>
  // The page as it drew itself: a page that builds its sections with JavaScript lists them here.
  let rendered: string | undefined
  try {
    drawn = await drawViews(
      chrome,
      html,
      matrixViews(artifactMeta(html).width ?? 1280, html, stopPage ?? ""),
      { probeResponsive: true, probeBlank: true, probeCuts: true },
      (drawnHtml) => {
        rendered = drawnHtml
      },
    )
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
  const sizes = [...new Set(drawn.map((v) => v.width))].join(" and ")
  const switched = declaresViews(html)
  const look =
    stopPage === null
      ? `${DESIGN_LOOK}${switched ? " --views shows every side of its switches in one picture." : ""}`
      : `Look at it: qualitylayer artifact shot ${stopPage}${switched ? " --views, which shows every side of its switches" : ""}, and once with --width ${drawn.at(-1)?.width}, as the App shows it beside the agent.`
  const next = `The page loaded at ${sizes} px in light and dark, ${renderIssues.length ? "with the issues above" : "with no runtime errors or blocked requests"}. ${[unseenWords(drawn), look].filter(Boolean).join(" ")}`
  // The source check's follow-up asks for the render that just happened.
  const { then_do: _render, ...checked } = source as S & { then_do?: string }
  return {
    ...checked,
    ...(rendered !== undefined ? { sections: pageSections(rendered) } : {}),
    valid: findings.length === 0,
    findings,
    verification: "source and render",
    next,
  }
}

const STAYS_LIGHT = {
  rule: "dark-theme",
  message:
    'The page does not follow the dark theme: there it stays light, and the App shows it as a light card. Use the --ql- variables it started with for its ground and text, or give your own colours a dark value under :root[data-theme="dark"].',
}

const DESIGN_LOOK =
  "Look at the pictures with artifact shot --matrix and exercise the main path and recovery."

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
  root: string,
  scope: string,
  entry: ArtifactFile,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  if (flags.page !== undefined)
    return badArgs(`${entry.name} is a structured design; it has screens, not pages`)
  const checked = await designCheck(entry)
  if (!checked.ok) return checked
  const { html, source } = checked.data
  const about = { scope, file: relative(root, entry.path), path: entry.path }
  return ok({
    ...about,
    ...(flags.render === true
      ? await renderCheck(ctx, html, source, null)
      : sourceCheck(ctx, source)),
  })
}

/** The names of the parts of someone else's page are their words. */
const withTheirSections = <T extends { sections?: unknown }>(result: T) =>
  result.sections === undefined
    ? result
    : { ...result, sections: quotedBlock(JSON.stringify(result.sections)) }

export async function checkArtifactCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  if (isDesign(found.data.entry))
    return checkDesign(ctx, at.repo.root, found.data.home.scope, found.data.entry, flags)
  const selected = await pagesToCheck(at, found.data, flags.page)
  if (!selected.ok) return selected
  const results = []
  for (const entry of selected.data) {
    const checked = await plainArtifactCheck(
      ctx,
      found.data.home.root ?? at.repo.root,
      entry,
      found.data.entry.name,
      found.data.lasting !== undefined,
      flags,
    )
    if (!checked.ok) return checked
    const task = taskOfHome(at, found.data.home)
    const findings = [
      ...checked.data.source.findings,
      ...(await pictureFindings(ctx, task, checked.data.html)),
      ...(await codeFindings(ctx, task, checked.data.html)),
    ]
    const source = {
      ...checked.data.source,
      findings,
      valid: findings.length === 0,
      packing: checked.data.packing,
      scope: found.data.home.scope,
      file: checkedFile(found.data.lasting, entry),
      path: entry.path,
      page: basename(entry.path),
    }
    const stopPage = task !== null && (await stopOfFile(ctx, task, entry.file)) !== null
    if (flags.render !== true) {
      results.push(sourceCheck(ctx, source))
      continue
    }
    const drawn = await drawnPage(ctx, task, entry, checked.data.html)
    const asked = { ...source, findings: [...findings, ...drawn.findings] }
    results.push(await renderCheck(ctx, drawn.html, asked, stopPage ? name : null))
  }
  const told = (await isReceivedAt(ctx, found.data.entry.path))
    ? results.map(withTheirSections)
    : results
  // Several changed pages: one verdict, each finding with its page, each page's own result below.
  return ok(
    told.length === 1
      ? told[0]
      : {
          scope: found.data.home.scope,
          valid: results.every((each) => each.valid),
          findings: results.flatMap((each) =>
            each.findings.map((finding) => ({ page: each.page, ...finding })),
          ),
          pages: told,
        },
  )
}
