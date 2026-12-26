// The App's own type for a page that asks for it (page.html.tmpl): the file an agent writes stays free of
// a font's long line, and the page still reads the same in the App, in a picture and as a file.

import { geistFromStylesheet } from "../core/docs/mermaid-style.ts"

/** The App's Geist with its bytes in it, for a page opened with no network; empty where it is missing. */
export async function appFontFace(): Promise<string> {
  const { UI_CSS_PATH } = await import("./ui-assets.ts")
  const font = geistFromStylesheet(await Bun.file(UI_CSS_PATH).text())
  return font
    ? `@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,${font}) format("woff2")}`
    : ""
}

/** The page as its agent writes it, without the type that was put in for whoever reads it. */
export const withoutPageFont = (html: string): string =>
  html.replace(/<style>@font-face\{font-family:Geist;[^{}<]*\}<\/style>/g, "")

/** A page set in the start's own type (`--page-font`), with that type in it. */
export async function withPageFont(html: string): Promise<string> {
  if (!html.includes("--page-font")) return html
  const face = await appFontFace().catch(() => "")
  return face === "" ? html : `${html}<style>${face}</style>`
}
