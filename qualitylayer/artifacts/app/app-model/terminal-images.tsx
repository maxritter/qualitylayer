import "../../../src/ui/globals.css"
import React, { useState } from "react"
import { DEMO_TASK_ID } from "../../../src/ui/demo/identity.ts"
import { createRoot } from "react-dom/client"
import { App } from "../../../src/ui/App.tsx"
import { createDemoApi } from "../../../src/ui/demo/api.ts"
import { asNativeShell } from "../../../src/ui/native-shell.ts"
import type { RunAdapter } from "../../../src/ui/run-context.tsx"
import { chooseWindowView } from "../../../src/ui/agent-window/conversation/view-choice.ts"
import { DEFAULT_TERMINAL_APPEARANCE } from "../../../src/ui/agent-window/appearance.ts"
import { XtermView } from "../../../src/ui/agent-window/xterm-view.ts"
import { encodeFrame, FrameDecoder, type HostFrame } from "../../../src/core/run/protocol.ts"
import { provideFragments } from "../../../src/ui/reader/fragments.ts"
import * as fragments from "../../../src/ui/reader/fragments-entry.ts"
import fonts from "terminal-preview-fonts"
import examples from "terminal-preview-images"

// Production App, renderer and image interaction; only the agent socket and upload service are fixtures.
const demo = createDemoApi(undefined, "plan", {}, "plan-approve", "plan-ready", undefined, "chat")
provideFragments(fragments)
Object.assign(window,{__qlTerminalAppearance:{...DEFAULT_TERMINAL_APPEARANCE,webgl:false}})
location.hash = `#/task/${DEMO_TASK_ID}`
const params = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search)
let scenario = params.get("state") ?? "idle"
chooseWindowView("synthetic-run", scenario === "sent-images" ? "conversation" : "terminal")
let failNext = scenario === "error"
let finishUpload: (() => void) | undefined
let terminalRoot: HTMLElement | undefined
let terminalSocket: Socket | undefined
const input: string[] = []
Object.assign(window, { __terminalImageInput: input })
const fetchOriginal = window.fetch.bind(window)
window.fetch = async (request, init) => {
  const path = new URL(typeof request === "string" ? request : request instanceof URL ? request.href : request.url, location.protocol === "about:" ? "http://artifact.invalid/" : location.href).pathname
  const examples: Record<string,string> = {"/api/example/notes.txt":"Notes for this illustrative attachment.\n","/api/example/readme.md":"# Example\n\nThis is an illustrative Markdown attachment.\n","/api/example/source.ts":"export const ready = true\n"}
  if(examples[path])return new Response(examples[path],{headers:{"content-type":"text/plain"}})
  const encoded = (fonts as Record<string,string>)[path]
  return encoded ? new Response(Uint8Array.from(atob(encoded), c=>c.charCodeAt(0)), {headers:{"content-type":"font/woff2"}}) : fetchOriginal(request,init)
}
class Socket {
  static OPEN = 1
  readyState = 1
  bufferedAmount = 0
  onopen?: () => void
  onmessage?: (event: { data: string | ArrayBuffer }) => void
  onclose?: () => void
  sequence = 0
  images = 0
  constructor() {
    terminalSocket = this
    queueMicrotask(() => {
      this.onopen?.()
      this.authority()
      this.frame({type:"replay-begin",epoch:1,upTo:0,cols:100,rows:28,kind:"rebuild",truncated:false})
      this.frame({type:"replay-chunk",epoch:1,data:new TextEncoder().encode("\x1b[?2004hClaude Code · illustrative terminal\r\nPaste or drop an image, then press Enter when ready.\r\n\r\n❯ ")})
      this.frame({type:"replay-end",epoch:1})
    })
  }
  authority() {
    this.onmessage?.({data:JSON.stringify({type:"viewer-state",generation:1,controller:scenario!=="watching",canType:scenario!=="watching",canResize:scenario!=="watching",canStop:true,canTakeControl:scenario!=="watching"})})
  }
  frame(frame: HostFrame) { this.onmessage?.({data:new Uint8Array(encodeFrame(frame)).buffer}) }
  output(text: string) { this.frame({type:"output",seq:++this.sequence,data:new TextEncoder().encode(text)}) }
  send(bytes: ArrayBuffer) {
    for (const frame of new FrameDecoder("server").push(new Uint8Array(bytes))) if(frame.type==="input") {
      const text=new TextDecoder().decode(frame.data)
      input.push(text)
      const plain=text.replaceAll("\x1b[200~","").replaceAll("\x1b[201~","")
      this.output(/^\s*"\/illustrative\/attachments\/[^"\n]+\.(?:png|jpe?g|gif|webp)"\s*$/i.test(plain)?`[Image #${++this.images}] `:plain)
    }
  }
  close() { this.readyState=3;this.onclose?.() }
}
window.WebSocket=Socket as unknown as typeof WebSocket
const simulatePaste = () => {
  const data = new DataTransfer()
  data.items.add(new File([new Uint8Array([137,80,78,71,13,10,26,10])],"screenshot.png",{type:"image/png"}))
  terminalRoot?.querySelector("textarea")?.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}))
}
async function change(state: string) {
  scenario="watching"
  terminalSocket?.authority()
  finishUpload?.()
  finishUpload=undefined
  await new Promise(requestAnimationFrame)
  terminalRoot?.parentElement?.querySelector<HTMLButtonElement>(".q-run-image-status button:last-child")?.click()
  scenario=state
  failNext=state==="error"
  terminalSocket?.authority()
  terminalSocket?.output("\r\x1b[2K❯ ")
  input.length=0
  chooseWindowView("synthetic-run",state === "sent-images" ? "conversation" : "terminal")
  if(state!=="idle"&&state!=="sent-images") simulatePaste()
}
const adapter: RunAdapter = {
  ...demo.runs,
  conversation: async (...args) => {
    const snapshot=await demo.runs.conversation?.(...args)
    if(!snapshot||scenario!=="sent-images")return snapshot
    return {...snapshot,state:"idle" as const,reset:true,question:null,checklist:null,events:[{id:"received-image",kind:"user" as const,text:"What is on this image?",at:new Date().toISOString(),attachments:[{name:"screenshot.webp",type:"image/webp",size:examples.bytes,url:examples.url},{name:"report.pdf",type:"application/pdf",size:2048,url:"/api/example/report.pdf"},{name:"notes.txt",type:"text/plain",size:42,url:"/api/example/notes.txt"},{name:"readme.md",type:"text/plain",size:64,url:"/api/example/readme.md"},{name:"source.ts",type:"text/plain",size:32,url:"/api/example/source.ts"},{name:"archive.zip",type:"application/octet-stream",size:4096,url:"/api/example/archive.zip"}]}]}
  },
  list: async () => (await demo.runs.list()).map(run => ({...run,agent:"claude-code" as const,settings:{...run.settings!,model:"Opus 5.6"}})),
  attachFiles: async (_run,_draft,files) => {
    if(scenario==="uploading") await new Promise<void>(resolve=>{finishUpload=resolve})
    if(failNext) {failNext=false;throw new Error("Could not attach screenshot.png.")}
    return files.map(file=>({path:`/illustrative/attachments/${file.name}`,name:file.name,size:file.size,type:file.type||"text/plain"}))
  },
  attach(_run, options) {
    const view=new XtermView({...options,url:location.protocol === "about:" ? "about:blank" : options.url,onPresentation:state=>{
      options.onPresentation?.(state)
      if(state==="ready"&&scenario!=="idle"&&scenario!=="sent-images")simulatePaste()
    }})
    return {
      mount:async(root:HTMLElement)=>{terminalRoot=root;root.id="terminal-image-input";root.dataset.screenLabel="Paste or drop an image into the terminal";await view.mount(root)},
      write:(text:string)=>view.write(text),onInput:(listener:(text:string)=>void)=>view.onInput(listener),sendInput:(text:string)=>view.sendInput(text),
      resize:(cols:number,rows:number)=>view.resize(cols,rows),focus:()=>view.focus(),dispose:()=>view.dispose(),setTheme:(theme:Parameters<XtermView["setTheme"]>[0])=>view.setTheme(theme),setVisible:(visible:boolean)=>view.setVisible(visible),
      pasteImages:(paths:readonly string[])=>view.pasteImages(paths),
    }
  },
}
function Preview() {
  const [state,setState]=useState(scenario)
  const select=(value:string)=>{setState(value);void change(value)}
  return <>
    <aside className="image-preview-controls" aria-label="Prototype controls">
      <strong>Attachments in Terminal and Conversation</strong>
      <span>Production App and terminal; uploads and agent output are illustrative. Paste/drop inserts file paths without submitting. Nothing is saved or sent to an agent here.</span>
      <label>Example state <select value={state} onChange={event=>select(event.target.value)}><option value="idle">Ready</option><option value="sent-images">Sent attachment message</option><option value="uploading">Adding image</option><option value="inserted">Path inserted</option><option value="error">Upload failed</option><option value="watching">Watching</option></select></label>
      <button className="q-btn sm" type="button" onClick={()=>select("inserted")}>Simulate image paste</button>
    </aside>
    <div className="image-preview-app" id="image-message-preview" data-screen-label="Conversation image message"><App api={asNativeShell(demo.api)} look={demo.look} askWork={demo.askWork} runAdapter={adapter} events={false}/></div>
  </>
}
const setTheme=async(theme:string)=>{
  if(theme!=="light"&&theme!=="dark")return
  await demo.api.putConfig({theme})
  window.dispatchEvent(new Event("focus"))
}
window.addEventListener("ql:artifact-mode",event=>{void setTheme((event as CustomEvent<{theme:string}>).detail.theme)})
void setTheme(params.get("theme")??document.documentElement.dataset.theme??"light")
createRoot(document.getElementById("root")!).render(<Preview/>)
