// An artifact is shown in a sandboxed frame without allow-same-origin, so it cannot reach the App or the
// network. Before it is handed out, two things go into it: a policy that allows no network, first in
// the page, and a small script, the frame's only way to speak, that tells the App the page's natural
// size, its parts, the words selected and, once the person arms Feedback, the spot or area they marked.

import { SET_PAGE_THEME } from "../core/artifact/page-theme.ts"
import {
  ARTIFACT_REVISION_ATTRIBUTE,
  artifactRevisionMark,
  withoutArtifactRevision,
} from "../core/artifact/review-revision.ts"
import { firstTag } from "../core/spans.ts"
import { PAGE_EDIT } from "./artifact-bridge-edit.ts"
import {
  CODE_LINKS,
  PAGE_HEADINGS,
  PAGE_HEIGHT,
  PAGE_PLACES,
  PAGE_WINDOWS,
} from "./artifact-bridge-page.ts"

/** What an artifact may load: nothing from anywhere; inline styles and scripts, `data:` pictures and fonts.
 * A form sends nothing: the App's frame refuses it, and so does the exported file. */
export const ARTIFACT_PAGE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'"

/**
 * The policy first, before anything the page says can load or run (after a doctype only, which must
 * stay first): the parser puts a meta that stands before every tag into the head it makes itself.
 */
export function withPolicy(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_PAGE_CSP}">`
  const doctype = html.match(/^\s*<!doctype[^>]*>/i)?.[0] ?? ""
  return `${doctype}${meta}${html.slice(doctype.length)}`
}

/**
 * The frame's side. It posts `{ type: "ql:artifact", kind: "layout", size, sections }` whenever the
 * page's size or parts move, `kind: "selection"` with the selected words (empty when cleared),
 * `kind: "mark"` with the spot or region marked while Feedback is armed, `kind: "key"` for the App's
 * own keys pressed inside the frame, and `kind: "page"` with the file name when the person follows a
 * link to another page of the same folder artifact (the click is stopped, the App switches the page).
 * A page shown at its full length also says its headings and the files it names, `kind: "code"` with the
 * file whose part was opened, and `kind: "located"` with where the saved comments it was asked about
 * stand now. While the page is edited it says which text is chosen and what was typed there
 * (artifact-bridge-edit.ts). It listens to its parent only, and only for the mode: marks offered, Feedback armed, theme,
 * panning, full length, the files that open; and for the places to find.
 */
export const BRIDGE = `(() => {
  const setTheme = ${SET_PAGE_THEME};
  const post = (data) => parent.postMessage(Object.assign({ type: "ql:artifact" }, data), "*");
  const failed = (value) => { let message; try { message = String(value && value.message || value || "The artifact's script failed"); } catch (_) { message = "The artifact's script failed"; } post({ kind: "runtime-error", message: message.slice(0, 600) }); };
  addEventListener("error", (event) => { if (event.message) failed(event.message); });
  addEventListener("unhandledrejection", (event) => failed(event.reason));
  const DIAGRAM = "[data-ql-diagram]";
  const DIAGRAM_NODE = "g.node[data-ql-part]";
  let panning = false;
  // At the page's first layout and again once it has loaded, so the App has a picture of the
  // revision it shows before the next one lands, however soon that is.
  let snapped = false;
  // Which document speaks: the one before may still report while the App already holds the next.
  const documentId = Math.random().toString(36).slice(2);
  const snapSoon = () => setTimeout(() => { try { snapshot(); } catch (_) {} }, 450);
  const flat = (text, n) => String(text || "").replace(/\\s+/g, " ").trim().slice(0, n);
  // States a page declares with data-ql-state on its parts: one shows at a time, the first by default.
  let shownState = null, wantedState = null;
  const stateParts = () => Array.from(document.querySelectorAll("[data-ql-state]")).filter((el) => el && el.hasAttribute && el.hasAttribute("data-ql-state"));
  const stateNames = () => {
    const names = [];
    for (const el of stateParts()) { const name = flat(el.getAttribute("data-ql-state"), 40); if (name && !names.includes(name)) names.push(name); if (names.length >= 12) break; }
    // Again on every report, so parts a script adds later follow the state shown.
    if (names.length) showState(names.includes(shownState) ? shownState : names.includes(wantedState) ? wantedState : names[0]);
    return names;
  };
  // Hidden by one rule, never by the part's own style, so an authored display (flex, grid) comes back.
  let stateStyle = null;
  const showState = (name) => {
    shownState = name;
    if (!stateStyle) {
      stateStyle = document.createElement("style");
      stateStyle.setAttribute("data-ql-bridge-ui", "1");
      stateStyle.textContent = "[data-ql-state-off]{display:none !important}";
    }
    if (!stateStyle.isConnected) (document.head || document.documentElement).appendChild(stateStyle);
    for (const el of stateParts()) {
      if (flat(el.getAttribute("data-ql-state"), 40) === name) {el.removeAttribute("data-ql-state-off"); if(el.hidden)el.hidden=false;}
      else if (!el.hasAttribute("data-ql-state-off")) el.setAttribute("data-ql-state-off", "");
    }
  };
  const parts = () => Array.from(document.querySelectorAll("[data-screen-label][id]")).map((el) => {
    const r = el.getBoundingClientRect();
    const owner=el.closest?.("[data-ql-state]");
    const part = { id: el.id, state: owner ? flat(owner.getAttribute("data-ql-state"),40) : undefined, label: el.getAttribute("data-screen-label") || "", top: Math.round(r.top + scrollY), left: Math.round(r.left + scrollX), width: Math.round(r.width), height: Math.round(r.height) };
    const marked = Array.from(el.querySelectorAll("[data-ql-focus]")).map((m) => m.getBoundingClientRect()).filter((m) => m.width > 0 && m.height > 0);
    if (marked.length) {
      const top = Math.min(...marked.map((m) => m.top)), left = Math.min(...marked.map((m) => m.left));
      const bottom = Math.max(...marked.map((m) => m.bottom)), right = Math.max(...marked.map((m) => m.right));
      part.focus = { top: Math.round(top + scrollY), left: Math.round(left + scrollX), width: Math.round(right - left), height: Math.round(bottom - top) };
    }
    const drawn = ink(el, r);
    if (drawn) part.ink = drawn;
    return part;
  });
  // What a section draws side to side: its text, pictures, controls and boxes with a border or a fill,
  // so a preview fits the drawing rather than a section box that runs empty to the page's edge.
  const ink = (el, box) => { try { return drawnSpan(el, box); } catch (_) { return null; } };
  const drawnSpan = (el, box) => {
    if (box.width <= 0 || !el.children) return null;
    let left = Infinity, right = -Infinity, seen = 0;
    const take = (rect) => { if (rect.width > 0 && rect.height > 0) { left = Math.min(left, rect.left); right = Math.max(right, rect.right); } };
    const texts = (node) => {
      for (const text of Array.from(node.childNodes || [])) {
        if (text.nodeType === 3 && text.textContent.trim() !== "") { const range = document.createRange(); range.selectNodeContents(text); take(range.getBoundingClientRect()); }
      }
    };
    const walk = (node) => {
      for (const child of Array.from(node.children || [])) {
        if (++seen > 1500) return;
        if (/^(SCRIPT|STYLE|LINK|META|TEMPLATE)$/.test(child.tagName)) continue;
        const css = getComputedStyle(child);
        // A display: contents wrapper has no box of its own: what it holds is still drawn.
        if (css.display === "contents") { texts(child); walk(child); continue; }
        const rect = child.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0 || css.visibility === "hidden") continue;
        const edge = (side) => parseFloat(css["border" + side + "Width"]) > 0;
        const boxed = edge("Left") || edge("Right") || edge("Top") || edge("Bottom") || !/rgba\\(0, 0, 0, 0\\)|transparent/.test(css.backgroundColor) || (css.backgroundImage && css.backgroundImage !== "none") || css.boxShadow !== "none" || (css.outlineStyle && css.outlineStyle !== "none");
        if (boxed || /^(IMG|SVG|CANVAS|VIDEO|INPUT|BUTTON|SELECT|TEXTAREA|IFRAME|PICTURE|HR|TABLE)$/i.test(child.tagName)) { take(rect); continue; }
        texts(child);
        walk(child);
      }
    };
    texts(el);
    walk(el);
    if (!Number.isFinite(left) || seen > 1500) return null;
    left = Math.max(box.left, left); right = Math.min(box.right, right);
    if (right - left <= 0 || right - left >= box.width - 1) return null;
    return { left: Math.round(left + scrollX), width: Math.round(right - left) };
  };
${PAGE_HEIGHT}${PAGE_HEADINGS}${PAGE_WINDOWS}  let last = "";
  const report = () => {
    const root = document.documentElement, body = document.body;
    const declared = stateNames();
    // A frame inside a hidden tab has no viewport: its zero-sized parts would replace the real layout.
    if (root.clientWidth === 0 && root.clientHeight === 0) return;
    const size = { width: Math.max(root.scrollWidth, body ? body.scrollWidth : 0), height: pageHeight() };
    const visibleChildren = (el) => el.children.length > 2048 ? [el] : Array.from(el.children).filter(child => !/^(SCRIPT|STYLE|LINK|META|TEMPLATE)$/.test(child.tagName) && child.getBoundingClientRect().height > 0);
    let content = body;
    for (let depth = 0; content && depth < 16; depth++) {
      const children = visibleChildren(content);
      if (children.length !== 1 || children[0] === content) break;
      content = children[0];
    }
    if (content) {
      const children = visibleChildren(content);
      const bottom = Math.max(...(children.length ? children : [content]).map(el => el.getBoundingClientRect().bottom + scrollY));
      if (Number.isFinite(bottom) && bottom > 0) size.contentHeight = Math.min(size.height, Math.ceil(bottom + (parseFloat(getComputedStyle(content).paddingBottom) || 0)));
    }
    const text = JSON.stringify(Object.assign({ size, sections: parts() }, declared.length ? { states: declared, state: shownState } : {}, full ? { headings: headings(), code: codePlaces().map(({ path, top }) => ({ path, top })) } : {}));
    try { answerPlaces(); } catch (_) {}
    if (text === last) return;
    last = text;
    post(Object.assign({ kind: "layout" }, JSON.parse(text)));
    if (!snapped) { snapped = true; try { snapshot(); } catch (_) {} }
    parent.postMessage({ type: "qualitylayer:height", height: size.height }, "*");
  };
  let queued = false;
  // A hidden cross-origin frame gets no animation frames (the App hides a preview until its first layout),
  // so a timer reports too: whichever comes first.
  const run = () => { if (!queued) return; queued = false; report(); };
  const soon = () => { if (queued) return; queued = true; requestAnimationFrame(run); setTimeout(run, 100); };
  addEventListener("load", report);
  addEventListener("resize", soon);
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", report); else report();
  const watch = () => {
    const ro = new ResizeObserver(soon);
    ro.observe(document.documentElement);
    if (document.body) ro.observe(document.body);
    const PARTS = "[data-screen-label][id],[data-ql-state],[data-ql-code]," + DIAGRAM + "," + DIAGRAM_NODE;
    const containsPart = (node) => node instanceof Element && (node.matches(PARTS) || node.querySelector(PARTS));
    const mo = new MutationObserver((changes) => {
      if (changes.some((change) => change.type === "attributes"
        ? change.attributeName === "data-screen-label" || change.attributeName === "data-ql-state" || change.target.hasAttribute("data-screen-label") || change.target.matches(DIAGRAM_NODE) || change.attributeName === "data-ql-part"
        : [...change.addedNodes, ...change.removedNodes].some(containsPart))) soon();
    });
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["id", "data-screen-label", "data-ql-state", "data-ql-part", "transform"] });
    // The diagram can scroll without moving any of the page's other content.
    addEventListener("scroll", (event) => { if (event.target.matches?.(DIAGRAM)) soon(); }, true);
    const wo = new MutationObserver(() => lookForWindows());
    watchWindows(wo);
    addEventListener("pagehide", (event) => { if (event.persisted) return; ro.disconnect(); mo.disconnect(); wo.disconnect(); });
  };
  if (document.body) watch(); else addEventListener("DOMContentLoaded", watch);
  setTimeout(report, 400);
  // Parts inside an open shadow root are pointed at too: a walk up leaves a shadow root by its host.
  const upOf = (el) => el.parentElement || (el.parentNode && el.parentNode.host) || null;
  const closestDeep = (el, selector) => {
    for (let at = el, depth = 0; at && at.matches && depth < 80; at = upOf(at), depth++) if (at.matches(selector)) return at;
    return null;
  };
  const deepAt = (x, y) => {
    let el = document.elementFromPoint(x, y);
    for (let depth = 0; el && el.shadowRoot && depth < 16; depth++) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };
  const deepActive = () => {
    let el = document.activeElement;
    for (let depth = 0; el && el.shadowRoot && el.shadowRoot.activeElement && depth < 16; depth++) el = el.shadowRoot.activeElement;
    return el;
  };
  const sectionAt = (target, y) => {
    const el = target && target.matches ? closestDeep(target, "[data-screen-label]") : null;
    if (el) return el.getAttribute("data-screen-label") || undefined;
    let found;
    // A part the App hides (its own results, drawn under the page) has no box and stands nowhere.
    for (const p of parts()) if (p.top <= y && (p.width || p.height)) found = p.label;
    return found;
  };
  // Feedback is deliberate. Plain clicks, drags and selections always belong to the page. The App's
  // Feedback button arms one mark: while armed the page hears nothing, a click marks a spot, a drag an
  // area, Enter or Space the focused element, and Escape leaves. Selected words are only reported, so
  // the App can offer its Feedback chip beside them.
  let marking = false, armed = false;
  const owned = (el) => {
    if (!el) return "";
    const label = el.id ? document.querySelector("label[for='" + CSS.escape(el.id) + "']") : null;
    return flat(label ? [label.textContent, el.value].filter(Boolean).join(" · ") : (el.value || el.textContent || el.getAttribute && (el.getAttribute("alt") || el.getAttribute("aria-label")) || ""), 300);
  };
  const pickTarget = (el) => {
    if (!el || !el.matches) return el;
    const found = diagramNodeOf(el) || closestDeep(el, "[id],[data-testid],button,a,input,select,textarea,[role],section,article,header,nav,form,table");
    return found && found !== document.documentElement && found !== document.body ? found : el;
  };
  // In select mode a click points at the element itself when it shows something (a heading, a line of
  // text, a picture, a control), else at the nearest part around it; the path then widens it.
  const PLACE = "[data-ql-canvas-key],[data-ql-name],[data-screen-label],[id],[data-testid],[aria-label],button,a,input,select,textarea,[role],label,h1,h2,h3,h4,h5,h6,p,li,td,th,img,svg,section,article,header,nav,footer,main,aside,form,fieldset,table,ul,ol,dialog,figure";
  const placeOf = (el) => {
    if (!el || !el.matches) return el;
    const found = diagramNodeOf(el) || closestDeep(el, PLACE);
    return found && found !== document.documentElement && found !== document.body ? found : pickTarget(el);
  };
  const KIND = { button: "Button", a: "Link", input: "Field", select: "Field", textarea: "Field", label: "Label", form: "Form", fieldset: "Group", section: "Section", article: "Card", nav: "Navigation", header: "Header", footer: "Footer", main: "Main", aside: "Aside", table: "Table", tr: "Row", td: "Cell", th: "Cell", li: "Item", ul: "List", ol: "List", img: "Image", svg: "Image", figure: "Figure", dialog: "Dialog", h1: "Heading", h2: "Heading", h3: "Heading", h4: "Heading", h5: "Heading", h6: "Heading", p: "Text" };
  const short = (text, n) => { const t = flat(text, 200); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
  // A place in words: the author's name for it, or its kind and a few of its own words ("Button · Pay €29").
  const nameOf = (el) => {
    if (!el || !el.getAttribute) return "";
    if (diagramNodeOf(el) === el) return nodeLabel(el);
    const given = el.getAttribute("data-ql-name") || el.getAttribute("data-screen-label");
    if (given) return short(given, 60);
    const role = el.getAttribute("role");
    const tag = String(el.tagName || "").toLowerCase();
    const kind = role ? role.charAt(0).toUpperCase() + role.slice(1) : KIND[tag] || "";
    // Words only from a control, a heading or a line: a container's text runs its parts together.
    const leafy = !el.children || el.children.length === 0 || /^(BUTTON|A|LABEL|H[1-6]|P|LI|TD|TH|SUMMARY|LEGEND|CAPTION)$/.test(el.tagName);
    const own = el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") || (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) ? owned(el) : leafy && (el.textContent || "").length <= 80 ? el.textContent : "");
    const words = short(own, 32);
    if (kind && words) return kind + " · " + words;
    return kind || words || (el.id ? "#" + short(el.id, 40) : "");
  };
  // The place and the named parts around it, outermost first, at most six.
  const pathOf = (el) => {
    const out = [];
    for (let at = el, depth = 0; at && at !== document.body && at !== document.documentElement && depth < 40 && out.length < 6; at = upOf(at), depth++) {
      if (at !== el && !(at.matches && at.matches(PLACE))) continue;
      if (at === el || nameOf(at)) out.unshift(at);
    }
    if (!out.length && el) out.push(el);
    return out;
  };
  // A part's name on the path: its own, else what kind of part it is, so every crumb has a word.
  const labelOf = (el) => nameOf(el) || KIND[String(el.tagName || "").toLowerCase()] || "Element";
  // What the page shows, part by part, so the App can tell what an agent's revision changed.
  const snapshot = () => {
    const items = [];
    const seen = new Map();
    for (const el of Array.from(document.querySelectorAll(PLACE))) {
      if (items.length >= 1500) break;
      if (!el.getBoundingClientRect || (el.closest && el.closest("[data-ql-bridge-ui]"))) continue;
      const r = el.getBoundingClientRect();
      // A part another state hides still counts as there (with no box), so flipping states between two
      // revisions never reads as a change.
      const offState = Boolean(el.closest && el.closest("[data-ql-state-off]"));
      if ((!r.width || !r.height) && !offState) continue;
      // A control, a heading or a line reads all its words, nested tags (a span, a strong) included;
      // a container only its own, so one reworded line marks that line, not every part around it.
      const leaf = /^(BUTTON|A|LABEL|H[1-6]|P|LI|TD|TH|SUMMARY|LEGEND|CAPTION|DT|DD|OPTION)$/.test(el.tagName);
      let text = "";
      if (leaf) text = el.textContent || "";
      else for (const node of Array.from(el.childNodes || [])) if (node.nodeType === 3) text += node.textContent;
      text = flat(text || (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) ? el.value : "") || (el.getAttribute && (el.getAttribute("alt") || el.getAttribute("aria-label"))) || "", 120);
      const testId = el.getAttribute && el.getAttribute("data-testid");
      let key = el.id ? "#" + el.id : testId ? "@" + testId : pathOf(el).slice(-3).map(nameOf).join(" › ") + "|" + String(el.tagName).toLowerCase() + "|" + text;
      const n = (seen.get(key) || 0) + 1;
      seen.set(key, n);
      if (n > 1) key += "~" + n;
      items.push(offState ? { key: key.slice(0, 300), text, x: 0, y: 0, width: 0, height: 0 } : Object.assign({ key: key.slice(0, 300), text, x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), width: Math.round(r.width), height: Math.round(r.height) }, leaf ? { leaf: true } : {}));
    }
    post({ kind: "snapshot", items, document: documentId });
  };
  addEventListener("load", snapSoon);
  // At another width every line has another size: the next revision is compared with this one.
  let snapWidth = innerWidth;
  addEventListener("resize", () => { if (innerWidth === snapWidth) return; snapWidth = innerWidth; if (snapped) snapSoon(); });
${PAGE_PLACES}${PAGE_EDIT}  const describe = (raw) => {
    const el = pickTarget(raw);
    if (!el || !el.tagName) return null;
    if (diagramNodeOf(el) === el) return diagramTarget(el);
    const id = el.id ? flat(el.id, 160) : "";
    const testId = el.getAttribute ? flat(el.getAttribute("data-testid") || "", 160) : "";
    const tag = String(el.tagName || "").toLowerCase().slice(0, 32);
    const role = el.getAttribute ? flat(el.getAttribute("role") || "", 40) : "";
    const text = flat(owned(el), 120);
    const firstClass = typeof el.className === "string" ? el.className.trim().split(/\\s+/)[0] : "";
    const selector = id ? "#" + id : testId ? '[data-testid="' + testId + '"]' : tag + (firstClass ? "." + firstClass.slice(0, 48) : "");
    // The part pointed at, even when it is named by the section around it (a heading with no id).
    const canvasKey = raw.getAttribute?.("data-ql-canvas-key") || el.getAttribute?.("data-ql-canvas-key");
    const canvasElement = canvasKey && /^element-[0-9]+$/.test(canvasKey) && document.querySelectorAll('[data-ql-canvas-key="'+canvasKey+'"]').length===1 ? canvasKey : undefined;
    return Object.assign({ tag, selector }, canvasElement ? {canvasElement} : {}, id ? { id } : {}, testId ? { testId } : {}, role ? { role } : {}, text ? { text } : {});
  };
  const box = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
  const armedStyle = document.createElement("style");
  armedStyle.textContent = "*,*::before,*::after{cursor:crosshair !important;user-select:none !important;-webkit-user-select:none !important;touch-action:none !important}[data-ql-hover]{outline:1.5px dashed #2076c5 !important;outline-offset:2px !important}:root:not([data-ql-keys]) :focus-visible{outline:none !important}[data-ql-keys] :focus-visible{outline:2px solid #2076c5 !important;outline-offset:2px !important}";
  const pinStyle = document.createElement("style");
  pinStyle.textContent = "[data-ql-wash]{animation:ql-wash 6s ease forwards}@keyframes ql-wash{0%{opacity:0}8%{opacity:1}80%{opacity:1}100%{opacity:0}}@media (prefers-reduced-motion:reduce){[data-ql-wash]{animation:none}}";
  let press = null, drawn = null, hovered = null, hoverTag = null, pinLayer = null, trailingPointer = false;
  // The page's own styles stop at a shadow root: the armed look goes into each one pointed into.
  const shadowLooks = new Map();
  const lookInto = (el) => {
    const root = el && el.getRootNode ? el.getRootNode() : null;
    if (!armed || !root || root === document || !root.host || shadowLooks.has(root)) return;
    const look = armedStyle.cloneNode(true);
    look.setAttribute("data-ql-bridge-ui", "1");
    root.appendChild(look);
    shadowLooks.set(root, look);
  };
  // Select mode: Feedback stays on while the person points; each place they chose is remembered here,
  // by number, so the App can widen one to a part around it or drop it.
  let selecting = false, chosen = [], placeSeq = 0, addNext = false;
  // A chosen place follows its element: when the page reflows, its box is measured again and the App
  // hears the place anew in its slot, so the outline and the pins move with it.
  const boxKey = (r) => [Math.round(r.left + scrollX), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)].join(",");
  let following = null, followTimer = 0;
  const remeasure = () => {
    followTimer = 0;
    if (!selecting) return;
    for (const c of chosen) {
      if (!c.el || !c.el.isConnected || !c.el.getBoundingClientRect) continue;
      const r = c.el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const key = boxKey(r);
      if (key === c.box) continue;
      c.box = key;
      post(Object.assign({ kind: "mark" }, elementMark(c.el, r.top + scrollY, { place: c.place, replace: c.place })));
    }
  };
  const followSoon = () => { if (!followTimer && chosen.length) followTimer = setTimeout(remeasure, 80); };
  const follow = () => {
    if (!following) {
      if (typeof ResizeObserver !== "function" || typeof MutationObserver !== "function") return;
      const sizes = new ResizeObserver(followSoon);
      // The bridge's own outlines, tags and pins are no reflow of the page.
      const own = (node) => node.nodeType === 1 && node.hasAttribute("data-ql-bridge-ui");
      const pageEdit = (change) => {
        if (change.target.closest && change.target.closest("[data-ql-bridge-ui]")) return false;
        if (change.type === "attributes") return !/^data-ql-/.test(change.attributeName || "");
        if (change.type === "childList") return ![...change.addedNodes, ...change.removedNodes].every(own);
        return true;
      };
      const edits = new MutationObserver((changes) => { if (changes.some(pageEdit)) followSoon(); });
      following = { sizes, edits };
      edits.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      addEventListener("resize", followSoon);
    }
    following.sizes.disconnect();
    for (const c of chosen) if (c.el) following.sizes.observe(c.el);
    if (!chosen.length) unfollow();
  };
  const unfollow = () => {
    if (!following) return;
    following.sizes.disconnect();
    following.edits.disconnect();
    removeEventListener("resize", followSoon);
    following = null;
    if (followTimer) { clearTimeout(followTimer); followTimer = 0; }
  };
  const heldKeys = new Set();
  // Armed, or a press on an edited page that chooses a place to comment on.
  const pointing = () => armed || asking;
  const holding = () => pointing() || trailingPointer;
  const hoverPlace = (raw) => {
    const t = raw && raw.closest && !raw.closest("[data-ql-bridge-ui]") ? (selecting ? placeOf(raw) : pickTarget(raw)) : null;
    if (t === hovered) return;
    unhover();
    if (t && t !== document.documentElement && t !== document.body) { lookInto(t); hovered = t; t.setAttribute("data-ql-hover", ""); showHoverTag(t); }
  };
  const dropHoverTag = () => { if (hoverTag) { hoverTag.remove(); hoverTag = null; } };
  const unhover = () => { if (hovered) { hovered.removeAttribute("data-ql-hover"); hovered = null; } dropHoverTag(); };
  // The pointer leaving the frame takes the hover with it.
  addEventListener("pointerout", (event) => { if (!event.relatedTarget) unhover(); }, true);
  // The focus ring shows once Tab moves it, never for the focus the bridge sets itself.
  const keysShown = (on) => { const root = document.documentElement; if (!root || !root.setAttribute) return; if (on) root.setAttribute("data-ql-keys", ""); else root.removeAttribute("data-ql-keys"); };
  const showHoverTag = (el) => {
    dropHoverTag();
    const info = describe(el);
    const name = info?.diagramNode ? info.text : info?.selector;
    if (!name) return;
    const r = el.getBoundingClientRect();
    const said = selecting ? nameOf(el) || name : name;
    hoverTag = document.createElement("div");
    hoverTag.setAttribute("aria-hidden", "true");
    hoverTag.setAttribute("data-ql-bridge-ui", "1");
    hoverTag.textContent = said + " · " + Math.round(r.width) + "×" + Math.round(r.height);
    hoverTag.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;padding:2px 6px;border-radius:5px;background:#2076c5;color:#fff;font:500 11px/1.3 ui-monospace,Menlo,monospace;white-space:nowrap;left:0;top:0";
    document.documentElement.appendChild(hoverTag);
    // Above the part, inside the window: below it when there is no room above, left of the right edge.
    const tagWidth = hoverTag.offsetWidth || 0;
    hoverTag.style.left = Math.max(4, Math.min(Math.round(r.left), innerWidth - tagWidth - 4)) + "px";
    hoverTag.style.top = (r.top - 22 >= 4 ? Math.round(r.top - 22) : Math.max(4, Math.min(Math.round(r.bottom + 4), innerHeight - 22))) + "px";
  };
  // An outline past the page's edge would make the page larger, and the next measure larger again.
  const insidePage = (at, size, room) => {
    const from = Math.max(4, Math.round(at - 3)), to = Math.round(at + size + 3);
    return [from, Math.max(8, (room > 0 && at < room ? Math.min(to, room - 4) : to) - from)];
  };
  const renderPins = (pins) => {
    if (pinLayer) { pinLayer.remove(); pinLayer = null; }
    if (!Array.isArray(pins) || pins.length === 0) return;
    pinLayer = document.createElement("div");
    pinLayer.setAttribute("aria-hidden", "true");
    pinLayer.setAttribute("data-ql-bridge-ui", "1");
    pinLayer.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:2147483646";
    if (!pinStyle.isConnected) (document.head || document.documentElement).appendChild(pinStyle);
    const many = pins.filter((p) => p.kind === "select").length > 1;
    for (const p of pins.slice(0, 40)) {
      if (p.kind === "select") {
        const sel = document.createElement("div");
        const [left, width] = insidePage(p.x, p.width, document.documentElement.clientWidth), [top, height] = insidePage(p.y, p.height, document.documentElement.clientHeight);
        sel.style.cssText = "position:absolute;left:" + left + "px;top:" + top + "px;width:" + width + "px;height:" + height + "px;outline:1.5px solid #2076c5;border-radius:3px";
        for (const [h, v] of [["left", "top"], ["right", "top"], ["left", "bottom"], ["right", "bottom"]]) {
          const tick = document.createElement("span");
          tick.style.cssText = "position:absolute;width:8px;height:8px;" + h + ":-4px;" + v + ":-4px;border-" + h + ":2.5px solid #2076c5;border-" + v + ":2.5px solid #2076c5";
          sel.appendChild(tick);
        }
        if (many) { const num = document.createElement("span"); num.textContent = String(p.num); num.style.cssText = "position:absolute;top:-22px;left:-6px;width:18px;height:18px;border-radius:999px;border:2px solid #fff;background:#2076c5;color:#fff;font:600 10px/14px system-ui,sans-serif;text-align:center"; sel.appendChild(num); }
        pinLayer.appendChild(sel);
        continue;
      }
      if (p.kind === "pending") {
        const dot = document.createElement("span");
        dot.textContent = p.done ? "✓" : String(p.num);
        dot.style.cssText = "position:absolute;left:" + Math.max(0, Math.round(p.x - 9)) + "px;top:" + Math.max(0, Math.round(p.y - 9)) + "px;width:18px;height:18px;border-radius:999px;border:2px solid #fff;background:" + (p.done ? "#1f8a4c" : "#2076c5") + ";color:#fff;font:600 10px/14px system-ui,sans-serif;text-align:center;box-shadow:0 1px 3px rgb(0 0 0 / 25%)";
        pinLayer.appendChild(dot);
        continue;
      }
      if (p.kind === "changed") {
        const wash = document.createElement("div");
        wash.setAttribute("data-ql-wash", "");
        wash.style.cssText = "position:absolute;left:" + Math.round(p.x - 4) + "px;top:" + Math.round(p.y - 4) + "px;width:" + Math.round(p.width + 8) + "px;height:" + Math.round(p.height + 8) + "px;border-radius:6px;background:rgb(32 118 197 / 16%);box-shadow:0 0 0 1px rgb(32 118 197 / 28%)";
        pinLayer.appendChild(wash);
      }
    }
    // On the root, not the body: a positioned or centred body would shift every page-pixel box.
    document.documentElement.appendChild(pinLayer);
  };
  const drawBox = (a, b) => {
    if (!drawn) { drawn = document.createElement("div"); drawn.setAttribute("aria-hidden", "true"); drawn.setAttribute("data-ql-bridge-ui", "1"); drawn.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;border:1.5px solid #2076c5;background:rgb(32 118 197 / 10%);border-radius:4px"; document.documentElement.appendChild(drawn); }
    drawn.style.left = Math.min(a.x, b.x) + "px"; drawn.style.top = Math.min(a.y, b.y) + "px";
    drawn.style.width = Math.abs(b.x - a.x) + "px"; drawn.style.height = Math.abs(b.y - a.y) + "px";
  };
  const dropBox = () => { if (drawn) { drawn.remove(); drawn = null; } };
  const focusFirst = () => {
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    const first = document.querySelector("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])");
    if (first && first.focus) first.focus({ preventScroll: true });
  };
  const arm = (on) => {
    if (armed === on) return;
    press = null; dropBox(); unhover();
    armed = on;
    if (!on) { armedStyle.remove(); for (const look of shadowLooks.values()) look.remove(); shadowLooks.clear(); return; }
    (document.head || document.documentElement).appendChild(armedStyle);
    const selection = getSelection();
    if (selection) selection.removeAllRanges();
    focusFirst();
  };
  // A browser may refuse this until the page itself has the keyboard: then it is done when that comes.
  addEventListener("focus", (event) => { if (armed && event.target === window) focusFirst(); });
  // One mark ends single-shot mode; select mode stays armed while the person points.
  const marked = (data) => { if (!selecting) arm(false); post(Object.assign({ kind: "mark" }, data)); };
  const elementMark = (el, py, extra) => {
    const r = el.getBoundingClientRect();
    return Object.assign({ mark: "element", x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), width: Math.round(r.width), height: Math.round(r.height), section: sectionAt(el, py), quote: owned(el), target: describe(el), path: pathOf(el).map(labelOf), boxes: [box(r)] }, extra);
  };
  const choose = (el, py, shift) => {
    unhover();
    // After + in the App, the next plain click adds a place the way Shift-click does; a click on a
    // place already chosen adds nothing and leaves + on until a new place is added.
    const add = shift || addNext;
    if (add && chosen.some((c) => c.el === el)) return;
    addNext = false;
    const place = ++placeSeq;
    const entry = { place, el, box: boxKey(el.getBoundingClientRect()) };
    if (add) { if (chosen.length >= 12) return; chosen.push(entry); } else chosen = [entry];
    follow();
    marked(elementMark(el, py, { place, add: Boolean(add) }));
  };
  const spot = (rawEl, px, py, add) => {
    if (selecting) {
      const el = placeOf(rawEl);
      const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (el && r && r.width > 0 && r.height > 0 && el !== document.documentElement && el !== document.body) { choose(el, py, add); return; }
    }
    const el = pickTarget(rawEl);
    const info = describe(el);
    marked(Object.assign({ mark: "spot", x: Math.round(px), y: Math.round(py), section: sectionAt(el, py), quote: owned(el), boxes: [] }, info ? { target: info } : {}));
  };
  const stop = (event) => {
    if (!holding()) return false;
    if (event.cancelable) event.preventDefault();
    event.stopImmediatePropagation();
    // The click that ends a marked pointer sequence is consumed here, armed or not (select mode
    // stays armed), so it never lingers to eat the page's next real click.
    if (event.type === "click") trailingPointer = false;
    return true;
  };
  for (const name of ["mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "submit", "dragstart", "selectstart", "touchstart", "touchmove", "touchend", "mouseover", "mouseout", "mousemove", "pointerover", "pointerout"]) addEventListener(name, stop, { capture: true, passive: false });
  addEventListener("pointerdown", (event) => {
    if (!armed) trailingPointer = false;
    if (!stop(event) || !pointing() || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    press = { x: event.clientX, y: event.clientY, px: event.pageX, py: event.pageY, target: event.target };
  }, true);
  addEventListener("pointermove", (event) => {
    if (!stop(event) || !pointing()) return;
    if (!press) {
      keysShown(false);
      const first = event.composedPath ? event.composedPath()[0] : event.target;
      // The hover outlines what a click would choose.
      hoverPlace(first instanceof Element ? first : event.target instanceof Element ? event.target : null);
      return;
    }
    if (Math.abs(event.clientX - press.x) + Math.abs(event.clientY - press.y) < 8) return;
    unhover();
    drawBox(press, { x: event.clientX, y: event.clientY });
  }, true);
  addEventListener("pointerup", (event) => {
    if (!stop(event) || !pointing()) return;
    const at = press; press = null; asking = false;
    if (!at) return;
    trailingPointer = true;
    if (!drawn) { spot(deepAt(at.x, at.y) || at.target, at.px, at.py, event.shiftKey); return; }
    const r = drawn.getBoundingClientRect();
    dropBox();
    const inside = Array.from(document.querySelectorAll("h1,h2,h3,h4,label,p,span,button,input,small,li,td,th,a")).filter((el) => {
      const e = el.getBoundingClientRect();
      return e.width && e.left >= r.left - 2 && e.right <= r.right + 2 && e.top >= r.top - 2 && e.bottom <= r.bottom + 2 && !el.querySelector("label,p,span,button,input,small");
    }).map((el) => el.tagName === "INPUT" ? el.value : flat(el.textContent, 120)).filter(Boolean);
    const centre = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const seen = new Set();
    const targets = [];
    for (const el of Array.from(document.querySelectorAll("[id],[data-testid],button,a,input,select,textarea,[role]"))) {
      if (el.closest && el.closest("[data-ql-bridge-ui]")) continue;
      const e = el.getBoundingClientRect();
      if (!e.width || !e.height) continue;
      const ox = Math.max(0, Math.min(e.right, r.right) - Math.max(e.left, r.left));
      const oy = Math.max(0, Math.min(e.bottom, r.bottom) - Math.max(e.top, r.top));
      if (ox * oy > Math.min(e.width * e.height, r.width * r.height) * 0.25) {
        const info = describe(el);
        if (info && info.selector && !seen.has(info.selector)) { seen.add(info.selector); targets.push(info); if (targets.length >= 10) break; }
      }
    }
    const regionPlace = selecting ? ++placeSeq : 0;
    const adds = event.shiftKey || addNext;
    addNext = false;
    if (selecting) { if (adds) { if (chosen.length < 12) chosen.push({ place: regionPlace, el: null }); } else chosen = [{ place: regionPlace, el: null }]; follow(); }
    marked(Object.assign(selecting ? { place: regionPlace, add: adds } : {}, { mark: "region", x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), width: Math.round(r.width), height: Math.round(r.height), section: sectionAt(centre, r.top + scrollY), quote: flat(inside.join(" · "), 300) || owned(centre), boxes: [box(r)] }, targets.length ? { targets } : {}));
  }, true);
  addEventListener("pointercancel", () => { press = null; asking = false; trailingPointer = false; dropBox(); }, true);
  // Keys while armed: Tab moves between the page's controls, Enter or Space marks the focused one,
  // Escape leaves; nothing else reaches the page.
  const keyHold = (event) => {
    if (!armed && event.type === "keydown" && !event.repeat) heldKeys.delete(event.key);
    if (!armed && !heldKeys.has(event.key)) return;
    if (event.key === "Tab") { if (armed) keysShown(true); event.stopImmediatePropagation(); return; }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "keyup") { heldKeys.delete(event.key); return; }
    if (!armed) return;
    heldKeys.add(event.key);
    if (event.type !== "keydown") return;
    if (event.key === "Escape") { if (!selecting) arm(false); post({ kind: "key", key: "Escape" }); return; }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") { post({ kind: "key", key: event.key }); return; }
    if (event.key !== "Enter" && event.key !== " ") return;
    const active = deepActive();
    const el = active && active !== document.body ? active : document.documentElement;
    const r = el.getBoundingClientRect();
    spot(el, r.left + Math.min(r.width, 24) / 2 + scrollX, r.top + Math.min(r.height, 24) / 2 + scrollY, event.shiftKey);
  };
  for (const name of ["keydown", "keypress", "keyup"]) addEventListener(name, keyHold, true);
  // Selected words are reported, never marked: the App shows its Feedback chip beside them.
  let shown = false, picking = 0;
  const reportSelection = () => {
    picking = 0;
    const selection = getSelection();
    const words = !armed && marking && selection && selection.rangeCount && !selection.isCollapsed ? flat(selection.toString(), 600) : "";
    if (words.length < 3) { if (shown) { shown = false; post({ kind: "selection", quote: "" }); } return; }
    const range = selection.getRangeAt(0);
    const node = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    const boxes = Array.from(range.getClientRects()).filter((r) => r.width > 1).map(box);
    const first = range.getBoundingClientRect();
    shown = true;
    post({ kind: "selection", quote: words, x: Math.round(first.left + scrollX), y: Math.round(first.top + scrollY), section: sectionAt(node, first.top + scrollY), boxes });
  };
  document.addEventListener("selectionchange", () => { if (!picking) picking = setTimeout(reportSelection, 120); });
  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const data = event.data;
    if (!data || data.type !== "ql:artifact") return;
    if (data.kind === "pins") { renderPins(data.pins); return; }
    if (data.kind === "locate") { locate(data.places); return; }
    if (data.kind === "heading") { focusHeading(data.at); return; }
    if (data.kind === "widen") {
      const at = chosen.find((c) => c.place === data.place);
      const to = at && at.el ? pathOf(at.el)[data.depth] : null;
      if (!at || !to || !to.getBoundingClientRect || chosen.some((c) => c !== at && c.el === to)) return;
      unhover();
      at.el = to;
      const r = to.getBoundingClientRect();
      at.box = boxKey(r);
      follow();
      post(Object.assign({ kind: "mark" }, elementMark(to, r.top + scrollY, { place: at.place, replace: at.place })));
      return;
    }
    if (data.kind === "drop") { chosen = chosen.filter((c) => c.place !== data.place); follow(); return; }
    if (data.kind === "clear") { chosen = []; addNext = false; unfollow(); return; }
    if (data.kind === "add") { addNext = true; return; }
    if (data.kind === "focus-code") { focusCode(data.path); return; }
    if (onEditMessage(data)) return;
    if (data.kind !== "mode") return;
    marking = data.mark === true;
    selecting = data.select === true;
    if (!selecting) { chosen = []; addNext = false; unfollow(); }
    if (typeof data.state === "string" && data.state !== shownState) { wantedState = data.state; if (stateParts().some((el) => flat(el.getAttribute("data-ql-state"), 40) === data.state)) { showState(data.state); snapSoon(); } }
    if (data.pins !== undefined) renderPins(data.pins);
    arm(marking && data.armed === true);
    panning = data.pan === true;
    showFull(data.full === true);
    setCodePaths(data.code);
    if (data.edit) setEdit(data.edit);
    if (data.theme === "light" || data.theme === "dark") {
      setTheme(data.theme);
      if (typeof CustomEvent === "function") dispatchEvent(new CustomEvent("ql:artifact-mode", { detail: { theme: data.theme } }));
    }
    reportSelection();
    report();
  });
  // A link to another page of a folder artifact (a relative address of a .html file at the top of the
  // folder) switches the App's page. Fragment links stay in this srcdoc instead of resolving
  // against the embedding App URL; the parent canvas owns the scaled scroll position.
  const pageOf = (href) => {
    if (!href || /^(?:[a-z][a-z0-9+.-]*:|\\/|#)/i.test(href)) return null;
    const path = href.split(/[?#]/)[0].replace(/^\\.\\//, "");
    return /^[A-Za-z0-9_][A-Za-z0-9._-]*\\.html$/.test(path) ? path : null;
  };
  addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target && event.target.closest ? event.target.closest("a[href]") : null;
    if (!link || (link.target && link.target !== "_self")) return;
    const href = link.getAttribute("href");
    if (href && href.startsWith("#")) {
      event.preventDefault();
      let id; try { id = decodeURIComponent(href.slice(1)); } catch (_) { return; }
      if (!id) { post({ kind: "anchor", x: 0, y: 0 }); return; }
      const target = document.getElementById(id);
      if (!target) return;
      const rect = target.getBoundingClientRect();
      post({ kind: "anchor", x: Math.max(0, Math.round(rect.left + scrollX)), y: Math.max(0, Math.round(rect.top + scrollY)) });
      if (target.focus) target.focus({ preventScroll: true });
      return;
    }
    const page = pageOf(href);
    if (page === null) return;
    event.preventDefault();
    let section; try { section = href.includes("#") ? decodeURIComponent(href.slice(href.indexOf("#") + 1)) : undefined; } catch (_) { return; }
    if (section !== undefined && !/^[A-Za-z][A-Za-z0-9_-]{0,159}$/.test(section)) return;
    post(Object.assign({ kind: "page", page }, section ? { section } : {}));
  });
${CODE_LINKS}  const canScroll = (target, x, y) => {
    let el = target instanceof Element ? target : null;
    for (let depth = 0; el && depth < 40; depth++, el = el.parentElement) {
      const root = el === document.documentElement || el === document.body;
      const css = getComputedStyle(el);
      const hasX = (root || /auto|scroll/.test(css.overflowX)) && el.scrollWidth > el.clientWidth + 1;
      const hasY = (root ? css.overflowY !== "hidden" : /auto|scroll/.test(css.overflowY)) && el.scrollHeight > el.clientHeight + 1;
      if (hasX && ((x < 0 && el.scrollLeft > 0) || (x > 0 && el.scrollLeft < el.scrollWidth - el.clientWidth - 1))) return true;
      if (hasY && ((y < 0 && el.scrollTop > 0) || (y > 0 && el.scrollTop < el.scrollHeight - el.clientHeight - 1))) return true;
    }
    return false;
  };
  const pan = (event, x, y, unit) => {
    if (!panning || event.defaultPrevented || canScroll(event.target, x, y)) return;
    // The page behind an open window stays where it is.
    if (placedWindows.size) { event.preventDefault(); return; }
    if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) return;
    event.preventDefault();
    post({ kind: "scroll", x: Math.max(-4096, Math.min(4096, x)), y: Math.max(-4096, Math.min(4096, y)), unit });
  };
  addEventListener("wheel", (event) => {
    if (event.ctrlKey || event.metaKey) return;
    const sideways = event.shiftKey && event.deltaX === 0;
    pan(event, sideways ? event.deltaY : event.deltaX, sideways ? 0 : event.deltaY, event.deltaMode);
  }, { passive: false });
  let touch = null;
  addEventListener("touchstart", (event) => { touch = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; }, { passive: true });
  addEventListener("touchmove", (event) => {
    if (!touch || event.touches.length !== 1) { touch = null; return; }
    const next = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    pan(event, touch.x - next.x, touch.y - next.y, 3);
    touch = next;
  }, { passive: false });
  for (const name of ["touchend", "touchcancel"]) addEventListener(name, () => { touch = null; }, { passive: true });
  addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const t = event.target;
    // The artifact's modal owns its keys, including the browser's native Escape/cancel path.
    if (Array.from(document.querySelectorAll("dialog[open], [role='dialog'][aria-modal='true']")).some((el) => el.getClientRects().length > 0)) return;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const offsets = { ArrowDown: [0, 40], ArrowUp: [0, -40], ArrowLeft: [-40, 0], ArrowRight: [40, 0], PageDown: [0, innerHeight], PageUp: [0, -innerHeight], Home: [0, -innerHeight], End: [0, innerHeight] };
    const offset = offsets[event.key];
    if (panning && !full && offset && !canScroll(t, offset[0], offset[1])) { post({ kind: "key", key: event.key }); event.preventDefault(); return; }
    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && offset && !canScroll(t, offset[0], offset[1])) { post({ kind: "key", key: event.key }); event.preventDefault(); return; }
    if (!event.shiftKey && !event.isComposing && ["j", "k"].includes(event.key)) { post({ kind: "key", key: event.key }); return; }
    if (["c", "C", "f", "F", "Escape", "+", "=", "-", "0"].includes(event.key)) { post({ kind: "key", key: event.key }); if (event.key === "Escape") event.preventDefault(); }
  }, true);
})();`

const bridgeScript = (stamped: boolean): string =>
  `<script${stamped ? ` ${ARTIFACT_REVISION_ATTRIBUTE}` : ""}>${BRIDGE}</script>`

/** Install diagnostics before authored scripts can throw, with the no-network policy first. */
export function withBridge(html: string, revision?: string): string {
  const script = bridgeScript(revision !== undefined)
  const head = firstTag(html, /<head(?=[\s/>])/i)
  const at = head ? head.to : (html.match(/^\s*<!doctype[^>]*>/i)?.[0].length ?? 0)
  const placed = `${html.slice(0, at)}${script}${html.slice(at)}`
  const stamped = revision === undefined ? placed : placed + artifactRevisionMark(revision)
  return withPolicy(stamped)
}

/** The page as its file holds it: `withBridge` undone exactly, so writing it back changes nothing else. */
export function withoutBridge(html: string): string {
  const stamped = html.includes(bridgeScript(true))
  let out = stamped ? withoutArtifactRevision(html) : html
  for (const added of [
    `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_PAGE_CSP}">`,
    bridgeScript(stamped),
  ]) {
    const at = out.indexOf(added)
    if (at !== -1) out = out.slice(0, at) + out.slice(at + added.length)
  }
  return out
}
