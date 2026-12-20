import DOMPurify from "dompurify"
import type { ComponentSectionView } from "../../factory-contracts.ts"
import { renderComponentSectionToStaticHtml } from "../components-protocol/pointer.ts"
import { prepareSharedArtifact } from "./prepare-shared.ts"

const SHARED_STATIC_POLICY =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

const UNAVAILABLE_HTML = `<!doctype html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="${SHARED_STATIC_POLICY}"></head><body><p>A safe preview is unavailable in this browser. Use a current browser or ask the owner for a picture.</p></body></html>`

/** Shared artboards are inert previews. No artifact code runs, even inside the isolated frame. */
export function sharedArtifactHtml(html: string, theme: string = "light"): string {
  if (typeof window === "undefined") return UNAVAILABLE_HTML
  try {
    const purifier = DOMPurify(window)
    if (!purifier.isSupported) return UNAVAILABLE_HTML
    purifier.addHook("afterSanitizeAttributes", (node) => {
      if (node.nodeName !== "HTML") return
      node.setAttribute("data-theme", theme === "dark" ? "dark" : "light")
      node.classList.toggle("dark", theme === "dark")
      if (!node.getAttribute("lang")) node.setAttribute("lang", "en")
    })
    const clean = purifier.sanitize(prepareSharedArtifact(html), {
      WHOLE_DOCUMENT: true,
      ADD_TAGS: ["style"],
      FORBID_TAGS: [
        "script",
        "iframe",
        "object",
        "embed",
        "base",
        "meta",
        "form",
        "link",
        "animate",
        "animateMotion",
        "animateTransform",
        "set",
      ],
      FORBID_ATTR: [
        "srcdoc",
        "href",
        "xlink:href",
        "xml:base",
        "action",
        "formaction",
        "target",
        "ping",
      ],
      ALLOW_DATA_ATTR: true,
    })
    return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${SHARED_STATIC_POLICY}">${clean}`
  } catch {
    return UNAVAILABLE_HTML
  }
}

/**
 * Shared component sections ALWAYS serialize their static Tier 1 fallback only.
 * Never embeds live Tier 2 view HTML, scripts, iframes, or active links.
 * Every text node is strictly HTML-escaped by `renderComponentSectionToStaticHtml`,
 * and defense-in-depth sanitized through `sharedArtifactHtml` when DOMPurify supports the DOM.
 */
export function sharedComponentSectionsHtml(
  sections: readonly ComponentSectionView[],
  theme: string = "light",
): string {
  const resolvedTheme = theme === "dark" ? "dark" : "light"
  const body = sections.map((section) => renderComponentSectionToStaticHtml(section)).join("")
  const raw = `<html lang="en" data-theme="${resolvedTheme}"${resolvedTheme === "dark" ? ' class="dark"' : ""}><head><style>body{font-family:system-ui,sans-serif;margin:16px;line-height:1.5}.cp-static-section{margin-bottom:16px;padding:12px;border:1px solid #e6e6e6;border-radius:8px}</style></head><body>${body}</body></html>`
  const sanitized = sharedArtifactHtml(`<!doctype html>${raw}`, resolvedTheme)
  if (sanitized !== UNAVAILABLE_HTML) return sanitized
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${SHARED_STATIC_POLICY}">${raw}`
}
