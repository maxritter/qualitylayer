// The wireframe and panel page, drawn from a validated fence. It uses the HTML and CSS parsers, so it
// rides in /fragments.js (fragments-entry.ts), fetched once by the page rather than in /app.js.
import DOMPurify from "dompurify"
import { type DefaultTreeAdapterMap, parseFragment } from "parse5"
import {
  type FragmentKind,
  fragmentVocabulary,
  parseFence,
  sanitizeFragment,
} from "../../core/docs/fragments.ts"
import { escapeHtml } from "./html-escape.ts"
import panelCSS from "./panel.css?inline" with { type: "text" }
import wireCSS from "./wire.css?inline" with { type: "text" }

export function fragmentIds(kind: FragmentKind, html: string): Set<string> {
  const ids = new Set<string>()
  let index = 0
  const visit = (node: DefaultTreeAdapterMap["node"], region: string) => {
    if (!("tagName" in node)) return
    const get = (key: string) => node.attrs.find((a) => a.name === key)?.value
    if (kind === "panel" && /(?:^|\s)(panel|layer)(?:\s|$)/.test(get("class") ?? "")) {
      region = get("data-role") ?? String(index)
      index++
    }
    const id = get(kind === "panel" ? "data-id" : "id")
    if (id !== undefined) ids.add(kind === "panel" ? `${region}/${id}` : id)
    for (const child of node.childNodes) visit(child, region)
  }
  for (const child of parseFragment(html).childNodes) visit(child, "0")
  return ids
}

/** Only this renderer supplies scripts; the validated fragment is inert. */
export function fencedPage(
  kind: FragmentKind,
  source: string,
  theme: string,
  comment = false,
): string | null {
  const parsed = parseFence(kind, source)
  if (parsed.fragment === "") return null
  const safe = sanitizeFragment(kind, parsed.fragment)
  const vocabulary = fragmentVocabulary(kind)
  const fragment =
    typeof window === "undefined"
      ? safe
      : DOMPurify(window).sanitize(safe, {
          ALLOWED_TAGS: vocabulary.tags,
          ALLOWED_ATTR: vocabulary.attrs,
          ALLOW_DATA_ATTR: false,
        })
  if (fragment === "") return null
  const dark = theme === "dark"
  const tokens = dark
    ? "--ink:#ededed;--muted:#a1a1a1;--line:#444;--paper:#0a0a0a;--card:#202020;--accent:#5da3e5;--accent-soft:rgb(93 163 229 / 10%);--amber:#f7b23b"
    : "--ink:#171717;--muted:#4d4d4d;--line:#bdbdbd;--paper:#fff;--card:#f3f3f3;--accent:#2076c5;--accent-soft:rgb(32 118 197 / 8%);--amber:#9d6607"
  const script = `
const active=${comment};
const panel=${kind === "panel"};
const regions=[...document.querySelectorAll('.panel,.layer')];
for(const el of document.querySelectorAll('input,select,textarea,button,a')) {
  el.tabIndex=-1;
  if('readOnly' in el) el.readOnly=true;
  el.addEventListener('mousedown',e=>e.preventDefault());
  el.addEventListener('click',e=>e.preventDefault());
}
if(active) for(const el of document.querySelectorAll(panel?'[data-id]':'[id]')) {
  el.setAttribute('data-pinnable','');
  el.tabIndex=0;
}
function pin(e) {
  if(!active || !(e.target instanceof Element)) return;
  const el=e.target.closest(panel?'[data-id]':'[id]');
  if(!el) return;
  e.preventDefault();
  let id=panel?el.dataset.id:el.id;
  if(panel) {
    const region=el.closest('.panel,.layer');
    id=(region?.dataset.role??Math.max(0,regions.indexOf(region)))+'/'+id;
  }
  parent.postMessage({type:'qualitylayer:pin',id,label:(el.textContent||id).replace(/\\s+/g,' ').trim().slice(0,200)},'*');
}
document.addEventListener('click',pin);
document.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' ')pin(e)});
const report=()=>parent.postMessage({type:'qualitylayer:height',height:document.body.scrollHeight},'*');
addEventListener('load',report);
new ResizeObserver(report).observe(document.body);
report();`
  return `<!doctype html><html lang="en"><head><title>${escapeHtml(parsed.header.title ?? parsed.header.name ?? kind)}</title><style>:root{${tokens}}${wireCSS}${kind === "panel" ? panelCSS : ""}</style></head><body class="surface-${escapeHtml(parsed.header.surface ?? "desktop")}">${fragment}<script>${script}</script></body></html>`
}
