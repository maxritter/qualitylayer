// A stylesheet of an exported page: scoped to its section, and in the reader's light or dark.
import { type DefaultTreeAdapterTypes as Html, serialize } from "parse5"
import { scopeArtifactCss } from "../core/export/scope-css.ts"
import { followSystem } from "../core/export/system-theme.ts"
import { escapeHtml } from "./export-files-validate.ts"
import { attrOf } from "./export-live-frames.ts"

/** `media` for one theme only: such a sheet follows the file's switch like a rule for that theme. */
const ONE_THEME = /^[\w\s():-]*prefers-color-scheme[\w\s():-]*$/

export function pageSheet(
  style: Html.Element,
  scopeClass: string,
  classes: ReadonlySet<string>,
): string {
  const css = scopeArtifactCss(serialize(style), scopeClass, classes)
  if (!css) return ""
  const media = attrOf(style, "media")
  if (!media) return `<style>${followSystem(css)}</style>`
  if (ONE_THEME.test(media)) return `<style>${followSystem(`@media ${media}{${css}}`)}</style>`
  return `<style media="${escapeHtml(media)}">${followSystem(css)}</style>`
}
