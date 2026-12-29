// Terminal and JSON output formatting for `artifact shot`.

import { basename } from "node:path"
import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import type { Result } from "../../ctx.ts"
import type { ShotDiagnostics } from "../../server/render.ts"
import type { View } from "./artifact-render.ts"

export type SavedShotPicture = { picture: string } & View & ShotDiagnostics

function formatShotTerminalText(input: {
  shown: { artifact: string; scope: string; path: string; page?: string }
  saved: SavedShotPicture[]
  matrix: boolean
  packing: unknown[]
  query?: string
  section?: string
}): string {
  const { shown, saved, matrix, packing, query, section } = input
  const lines: string[] = []
  if (matrix) {
    lines.push("written:")
    for (const each of saved) lines.push(`  ${each.picture} (${each.width}px ${each.theme})`)
  } else {
    const first = saved[0]
    if (first !== undefined)
      lines.push(`written: ${first.picture} (${first.width}px ${first.theme})`)
  }
  lines.push(`artifact: ${shown.artifact} (${shown.scope})`)
  lines.push(`path: ${shown.path}`)
  if (shown.page !== undefined) lines.push(`page: ${shown.page}`)
  if (query !== undefined) lines.push(`query: ${query}`)
  if (section !== undefined) lines.push(`section: ${section}`)
  if (matrix) {
    lines.push(`errors: ${saved.reduce((total, each) => total + each.errors.length, 0)}`)
  } else {
    const first = saved[0]
    if (first?.clipped !== undefined) lines.push(`clipped: ${JSON.stringify(first.clipped)}`)
    lines.push(`errors: ${JSON.stringify(first?.errors ?? [])}`)
    lines.push(`blocked: ${JSON.stringify(first?.blocked ?? [])}`)
  }
  lines.push(`packing: ${JSON.stringify(packing)}`)
  return lines.join("\n")
}

export function buildShotResult(input: {
  entry: ArtifactFile
  scope: ArtifactHome["scope"]
  saved: SavedShotPicture[]
  matrix: boolean
  packing: unknown[]
  hasPage: boolean
  query?: string
  section?: string
  /** What the picture leaves out. */
  note?: string
}): Result<unknown> {
  const { entry, scope, saved, matrix, packing, hasPage, query, section, note } = input
  const shown = {
    artifact: entry.name,
    scope,
    path: entry.path,
    ...(hasPage ? { page: basename(entry.path) } : {}),
  }
  const extras = {
    packing,
    ...(query !== undefined ? { query } : {}),
    ...(section !== undefined ? { section } : {}),
    ...(note !== undefined ? { note } : {}),
  }
  const drawnText = formatShotTerminalText({
    shown,
    saved,
    matrix,
    packing,
    query,
    section,
  })
  const terminalText = note === undefined ? drawnText : `${drawnText}\n${note}`
  if (matrix) {
    const written = saved.map((each) => each.picture)
    return {
      ok: true,
      data: {
        ...shown,
        pictures: saved,
        files: written,
        written,
        errors: saved.reduce((total, each) => total + each.errors.length, 0),
        ...extras,
      },
      terminalText,
    }
  }
  const first = saved[0]
  return {
    ok: true,
    data: {
      ...shown,
      ...first,
      ...(first !== undefined ? { file: first.picture, written: first.picture } : {}),
      ...extras,
    },
    terminalText,
  }
}
