import { type RefObject, useLayoutEffect } from "react"

/** One active sandbox. Preserve local form edits per view in this tab only.
 * Never send values to an API, log them or expose them to a different source. */
export type PreviewInputs = Map<string, Map<string, string>>
export const inputMemory = `<script>(()=>{
const fields=()=>Array.from(document.querySelectorAll("input,textarea,select")).filter(n=>{
  const autocomplete=[n.autocomplete,n.form?.autocomplete].join(" ")
  return /^(text|search|number|email|tel|url|checkbox|radio|range|textarea|select-one|date|time|datetime-local|month|week|color)$/.test(n.type)
    && !/(off|password|one-time-code|credit|cc-)/i.test(autocomplete) && !n.disabled
})
const key=(n,i)=>JSON.stringify([i,n.type,n.id,n.name])
const toggle=n=>n.type==="checkbox"||n.type==="radio"
function remember(e){
 if(!e.isTrusted)return
 const n=e.target,i=fields().indexOf(n)
 if(i<0||i>99)return
 parent.postMessage({type:"ql:view-input",key:key(n,i),value:toggle(n)?String(n.checked):n.value},"*")
}
let lastY=-1
window.addEventListener("scroll",()=>{
  if(scrollY===lastY)return
  lastY=scrollY
  parent.postMessage({type:"ql:view-input",key:"scrollY",value:String(scrollY)},"*")
},{passive:true})
document.addEventListener("input",remember,true)
document.addEventListener("change",remember,true)
window.addEventListener("message",e=>{
 if(e.source!==parent||e.data?.type!=="ql:restore-view")return
 const values=new Map(e.data.entries)
 const y=Number(values.get("scrollY"));if(Number.isFinite(y))window.scrollTo(0,y)
 fields().forEach((n,i)=>{
   const v=values.get(key(n,i))
   if(typeof v!=="string")return
   if(toggle(n))n.checked=v==="true";else n.value=v
 })
})
window.addEventListener("load",()=>parent.postMessage({type:"ql:view-ready"},"*"))
})()</script>`

/** The live preview's frame window when it sent this message, else null. The frame is
 * ArtifactPageFrame's sandbox="allow-scripts" frame, so its origin is opaque ("null"). */
export function previewSender(
  node: RefObject<HTMLDivElement | null>,
  event: MessageEvent,
): Window | null {
  const guest = node.current?.querySelector("iframe")?.contentWindow
  return guest && event.source === guest && event.origin === "null" ? guest : null
}

function isViewInput(message: unknown): message is { key: string; value: string } {
  const m = message as { type?: unknown; key?: unknown; value?: unknown } | null
  return (
    m?.type === "ql:view-input" &&
    typeof m.key === "string" &&
    m.key.length <= 250 &&
    typeof m.value === "string" &&
    m.value.length <= 8000
  )
}

export function usePreviewInputs(
  node: RefObject<HTMLDivElement | null>,
  values: PreviewInputs,
  key: string,
) {
  useLayoutEffect(() => {
    const receive = (event: MessageEvent) => {
      const guest = previewSender(node, event)
      if (!guest) return
      const message = event.data
      if (message?.type === "ql:view-ready") {
        const entries = values.get(key)
        if (entries) guest.postMessage({ type: "ql:restore-view", entries: [...entries] }, "*")
        return
      }
      if (!isViewInput(message)) return
      const entries = values.get(key) ?? new Map<string, string>()
      if (entries.size >= 100 && !entries.has(message.key)) return
      entries.set(message.key, message.value)
      values.delete(key)
      if (values.size >= 24) values.delete(values.keys().next().value ?? "")
      values.set(key, entries)
    }
    window.addEventListener("message", receive)
    return () => window.removeEventListener("message", receive)
  }, [node, key, values])
}
