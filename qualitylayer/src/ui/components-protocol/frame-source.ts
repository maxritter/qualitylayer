// Hardened Tier 2 srcDoc builder for QL Component Protocol v1.0.0.
// Injects no-network CSP FIRST, the App's line to the page, read-only STILL_GUARD from artifact-frame-source.ts,
// closed --ql-* tokens, per-mount correlation token, and bundled bridge-client.js.

import { COMPONENT_BRIDGE_LIMITS } from "../../factory-contracts.ts"
import { STILL_GUARD } from "../artifact/artifact-frame-source.ts"
import { PAGE_LINE } from "../sandbox-line.ts"
import { type ComponentTheme, resolveComponentTokens, sanitizeTokenValue } from "./tokens.ts"

export const COMPONENT_NO_NETWORK_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; navigate-to 'none'"

/** Additional sandbox hardening: prevent popup attempts and global navigation shortcuts. */
const NAV_AND_POPUP_GUARD = `<script>(() => {
  try { window.open = () => null; } catch {}
  addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && ["k", "K", "r", "R", "l", "L", "w", "W"].includes(event.key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
})();</script>`

function escapeInlineScript(source: string): string {
  return source.replace(/<\/script/gi, "<\\/script")
}

function buildTokenStyle(
  theme: ComponentTheme,
  tokens: Readonly<Record<`--ql-${string}`, string>>,
): string {
  const decls = Object.entries(tokens)
    .map(([name, value]) => `${name}:${sanitizeTokenValue(value)}`)
    .join(";")
  const bg = sanitizeTokenValue(tokens["--ql-bg"] ?? "#ffffff")
  const text = sanitizeTokenValue(tokens["--ql-text"] ?? "#171717")
  const font = sanitizeTokenValue(
    tokens["--ql-font-text"] ?? '"Geist", ui-sans-serif, system-ui, sans-serif',
  )
  return `<style>:root{color-scheme:${theme};${decls}}html,body{margin:0;padding:0;background:${bg};color:${text};font-family:${font};}</style>`
}

function stripAuthorCspMeta(html: string): string {
  return html.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, "")
}

export type BuildComponentFrameSourceInput = {
  html: string
  client: string
  mount: string
  theme: ComponentTheme
  reducedMotion?: boolean
  readOnly?: boolean
  tokens?: Partial<Record<`--ql-${string}`, string>>
}

export function buildComponentFrameSource(
  input: BuildComponentFrameSourceInput,
): { ok: true; srcDoc: string } | { ok: false; reason: string } {
  const bytes = new TextEncoder().encode(input.html).byteLength
  if (bytes > COMPONENT_BRIDGE_LIMITS.viewBytes) {
    return { ok: false, reason: "Component view exceeds 512 KiB limit." }
  }

  const tokens = resolveComponentTokens(input.theme, input.tokens)
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${COMPONENT_NO_NETWORK_CSP}">`
  const tokenStyle = buildTokenStyle(input.theme, tokens)
  const bootstrap = `<script>window.__QL_MOUNT__=${JSON.stringify(input.mount).replaceAll("<", "\\u003c")};document.documentElement.dataset.theme=${JSON.stringify(input.theme)};document.documentElement.classList.toggle("dark",${JSON.stringify(input.theme)}==="dark");document.documentElement.dataset.reducedMotion=${JSON.stringify(String(Boolean(input.reducedMotion)))};document.documentElement.dataset.readOnly=${JSON.stringify(String(Boolean(input.readOnly)))};</script>`
  const clientScript = `<script>${escapeInlineScript(input.client)}</script>`

  // The policy, the guards and the bridge stand before the first byte of the file, never at a place
  // looked up in it: the parser puts them into the head it makes itself, whatever the file says. Its
  // own doctype and head tags are then ignored, and what its head holds still applies.
  const first = `${cspMeta}${tokenStyle}${PAGE_LINE}${STILL_GUARD}${NAV_AND_POPUP_GUARD}${bootstrap}${clientScript}`
  const html = stripAuthorCspMeta(input.html)
  // A piece of a page has no language of its own.
  const root = /<html\b/i.test(html) ? "" : '<html lang="en">'
  return { ok: true, srcDoc: `<!doctype html>${root}${first}${html}` }
}
