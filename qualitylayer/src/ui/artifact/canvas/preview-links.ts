import type { CanvasElement } from "../../../core/artifact/canvas-source.ts"
import type { CanvasDocument, Placement } from "../../../core/artifact/canvas-types.ts"

/** Overlay authored canvas transitions by original tag position and matching content in the selected screen.
 * Targets never leave the current document. The parent resolves the final destination. */
export function transitions(doc: CanvasDocument, frame: Placement, elements: CanvasElement[]) {
  const links = doc.links.filter((l) => l.frame === frame.id)
  return links.flatMap((link) => {
    const element = elements.find((e) => e.id === link.element)
    if (!element || element.ordinal === undefined) return []
    return [
      {
        tag: element.tag,
        ordinal: element.ordinal,
        text: element.text.trim().replace(/\s+/g, " "),
        element: link.element,
        target: link.target,
      },
    ]
  })
}

export function previewLinks(html: string, links: ReturnType<typeof transitions>) {
  if (!links.length) return html
  const data = JSON.stringify(
    links.map(({ tag, ordinal, text, element }) => ({ tag, ordinal, text, element })),
  ).replaceAll("<", "\\u003c")
  const bridge = `<script>(()=>{const links=${data};
 document.addEventListener("click",event=>{
 if(!event.isTrusted)return;
 for(const link of links){
 const node=event.target.closest(link.tag);
 if(!node||node.getAttribute("data-ql-canvas-key")!==link.element||document.querySelectorAll('[data-ql-canvas-key="'+link.element+'"]').length!==1||node.textContent.trim().replace(/\\s+/g," ")!==link.text)continue;
 event.preventDefault();event.stopImmediatePropagation();
 parent.postMessage({type:"ql:canvas-link",element:link.element},"*");return;
 }
 },true)})()</script>`
  return html.replace(/<head\b[^>]*>/i, (head) => head + bridge) === html
    ? html + bridge
    : html.replace(/<head\b[^>]*>/i, (head) => head + bridge)
}
