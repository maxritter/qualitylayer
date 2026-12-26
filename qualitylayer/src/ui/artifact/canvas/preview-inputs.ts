import { type RefObject, useLayoutEffect, useRef } from "react"
import { hearFrame } from "../../sandbox-line.ts"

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

type ViewInput = { key: string; value: string }

const isText = (value: unknown, longest: number) =>
  typeof value === "string" && value.length <= longest

function isViewInput(message: unknown): message is ViewInput {
  const m = message as { type?: unknown; key?: unknown; value?: unknown } | null
  return m?.type === "ql:view-input" && isText(m.key, 250) && isText(m.value, 8000)
}

/** Keeps one field of a view: at most 100 fields a view and 24 views, the oldest view goes first. */
function keepInput(values: PreviewInputs, view: string, { key, value }: ViewInput) {
  const entries = values.get(view) ?? new Map<string, string>()
  if (entries.size >= 100 && !entries.has(key)) return
  entries.set(key, value)
  values.delete(view)
  if (values.size >= 24) values.delete(values.keys().next().value ?? "")
  values.set(view, entries)
}

type Tell = (data: Record<string, unknown>) => void

/** Keeps what is typed into the view, and gives it back when the view loads again: over the line to the
 * page, which the returned ref takes from the frame. */
export function usePreviewInputs(
  node: RefObject<HTMLDivElement | null>,
  values: PreviewInputs,
  key: string,
): RefObject<Tell | null> {
  const tellRef = useRef<Tell | null>(null)
  useLayoutEffect(() => {
    const receive = ({ data }: MessageEvent) => {
      if (data?.type === "ql:view-ready") {
        const entries = values.get(key)
        if (entries) tellRef.current?.({ type: "ql:restore-view", entries: [...entries] })
        return
      }
      if (isViewInput(data)) keepInput(values, key, data)
    }
    return hearFrame(() => node.current?.querySelector("iframe"), receive)
  }, [node, key, values])
  return tellRef
}
