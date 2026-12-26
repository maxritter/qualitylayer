import {
  type CssNode,
  type FunctionNode,
  generate,
  ident,
  List,
  type ListItem,
  parse as parseCss,
  type Raw,
  type StringNode,
  type Url,
  type WalkContext,
  walk,
} from "css-tree"

const PICTURE_FUNCTIONS = new Set(["image-set", "-webkit-image-set", "image", "src"])

const localResource = (value: string) =>
  value.startsWith("#") ||
  /^data:(?:image\/|font\/|application\/(?:font|x-font|octet-stream))/i.test(value)

const isImport = (node: CssNode) =>
  node.type === "Atrule" && ident.decode(node.name).toLowerCase() === "import"

const isPictureFunction = (node: CssNode): node is FunctionNode =>
  node.type === "Function" && PICTURE_FUNCTIONS.has(ident.decode(node.name).toLowerCase())

const isLocalPicture = (node: CssNode): node is Url | StringNode =>
  (node.type === "Url" || node.type === "String") && localResource(node.value)

/** What the parser left as text: a value goes, and rules nested in a rule are made local in turn. */
function closeRaw(node: Raw, { declaration, block }: WalkContext): void {
  if (declaration) {
    declaration.value = {
      type: "Value",
      children: new List<CssNode>().fromArray([{ type: "Identifier", name: "none" }]),
    }
    return
  }
  // The parser leaves rules nested in a rule as text: they pass the same check on their own.
  const nested = block ? localArtifactCss(node.value) : ""
  if (!nested) throw new Error("Unparsed CSS")
  node.value = nested
}

/** The first picture of a function that is in the page itself, or none. */
function localPicture(node: FunctionNode): CssNode {
  const picture = node.children.toArray().find(isLocalPicture)
  return picture ? { type: "Url", value: picture.value } : { type: "Identifier", name: "none" }
}

function makeLocal(
  this: WalkContext,
  node: CssNode,
  item: ListItem<CssNode>,
  list: List<CssNode>,
): symbol | undefined {
  // A node that is no list's item (a rule's prelude, a declaration's value) is walked without one.
  const listed = Boolean(item && list)
  if (listed && isImport(node)) list.remove(item)
  if (node.type === "Url" && !localResource(node.value)) node.value = "data:,"
  if (node.type === "Raw") {
    closeRaw(node, this)
    return this.skip
  }
  if (!isPictureFunction(node)) return undefined
  if (listed) list.replace(item, list.createItem(localPicture(node)))
  return this.skip
}

/** Resource preparation uses plain syntax trees, so untrusted CSS never reaches a live DOM. */
export function localArtifactCss(
  css: string,
  context: "stylesheet" | "declarationList" = "stylesheet",
): string {
  try {
    const tree = parseCss(css, { context, parseCustomProperty: true })
    walk(tree, makeLocal)
    return generate(tree).replaceAll("<", "\\3c ")
  } catch {
    return ""
  }
}
