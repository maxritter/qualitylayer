export type ExportFormat = "pdf" | "png" | "html" | "markdown"
export type ExportPage = {
  title: string
  html: string
  width: number
  kind?: "document"
  section?: string
  state?: string
  /** The page's file name in its artifact folder, so links between exported pages keep working. */
  file?: string
}
export type ExportAsset = { name: string; type: string; base64: string }
export type ExportInput = {
  format: ExportFormat
  title: string
  name: string
  pages: ExportPage[]
  markdown?: string
  assets?: ExportAsset[]
  revision?: string
  /** With `markdown`: the text for the clipboard, formatted and with its pictures inside, not a file. */
  copy?: true
}
export type ExportFile = {
  name: string
  type: string
  base64: string
  /** What the person should know about a file that was still written (a page that is only a picture). */
  warning?: string
}
