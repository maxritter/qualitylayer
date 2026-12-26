import { type DefaultTreeAdapterTypes as Html, parse, serialize } from "parse5"
import { localArtifactCss } from "./inert-css.ts"

const inertTags = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "base",
  "meta",
  "link",
  "animate",
  "animatemotion",
  "animatetransform",
  "set",
])
const loadingAttributes = new Set([
  "href",
  "srcset",
  "imagesrcset",
  "srcdoc",
  "action",
  "formaction",
  "poster",
  "background",
  "ping",
  "base",
])

function portableWebLink(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== "https:" && url.protocol !== "http:") return false
    if (url.username || url.password) return false
    return (
      url.hostname !== "localhost" && url.hostname !== "[::1]" && !url.hostname.startsWith("127.")
    )
  } catch {
    return false
  }
}

const FRAGMENT_REF = /^#[a-zA-Z_][\w.:-]*$/

function keepSharedAttr(
  tagName: string,
  attr: { name: string; value: string },
  allowLinks: boolean,
): boolean {
  const lower = attr.name.toLowerCase()
  const tag = tagName.toLowerCase()
  if (lower === "href") {
    if (tag === "use" && FRAGMENT_REF.test(attr.value)) return true
    if (allowLinks && tag === "a" && (FRAGMENT_REF.test(attr.value) || portableWebLink(attr.value)))
      return true
    return false
  }
  if (lower.startsWith("on") || loadingAttributes.has(lower)) return false
  return lower !== "src" || /^data:image\//i.test(attr.value)
}

function sanitizeStyleChildren(node: Html.Element): void {
  const css = node.childNodes
    .filter((child): child is Html.TextNode => child.nodeName === "#text")
    .map((child) => child.value)
    .join("")
  for (const child of node.childNodes) {
    if (child.nodeName === "#text" && "value" in child) child.value = localArtifactCss(css)
  }
}

function sanitizeSharedTree(parent: Html.ParentNode, allowLinks: boolean): void {
  parent.childNodes = parent.childNodes.filter(
    (node) => !("tagName" in node && inertTags.has(node.tagName.toLowerCase())),
  )
  for (const node of parent.childNodes) {
    if (!("tagName" in node)) continue
    node.attrs = node.attrs
      .filter((attr) => keepSharedAttr(node.tagName, attr, allowLinks))
      .map((attr) =>
        attr.name.toLowerCase() === "style"
          ? { ...attr, value: localArtifactCss(attr.value, "declarationList") }
          : attr,
      )
    if (node.tagName.toLowerCase() === "style") sanitizeStyleChildren(node)
    sanitizeSharedTree(node, allowLinks)
    if ("content" in node) sanitizeSharedTree((node as Html.Template).content, allowLinks)
  }
}

export function prepareSharedArtifact(html: string, options: { links?: boolean } = {}): string {
  const tree = parse(html)
  sanitizeSharedTree(tree, Boolean(options.links))
  return serialize(tree)
}
