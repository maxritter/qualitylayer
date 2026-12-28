// Edit on the page itself, the frame's side: a click on a text puts the cursor in it, Enter or a click
// elsewhere keeps what was typed, Escape puts the text back. The App says which texts of the source can
// change (core/artifact/page-units.ts); this finds each in the page by its tag, words and position, and
// only where the page shows exactly what the source says. What a script drew, the proof and recorded
// pictures stay locked. It answers with words and the numbers of the text's own inner elements, never with
// markup. Where the App takes marks, a click on anything that is no text of the source chooses it as a place
// to comment on, and so does a chosen text once the App asks for it. Part of the bridge
// (artifact-bridge.ts), so `post`, `spot` and `choose` are the bridge's own.

export const PAGE_EDIT = `
  const EDIT_CLOSED = "script,style,noscript,template,textarea,svg,math,iframe,object,select,pre,[data-ql-proof],[data-ql-bridge-ui]";
  const EDIT_CSS = "[data-ql-text]{cursor:text !important}[data-ql-text]:hover:not([data-ql-chosen],:has([data-ql-text]:hover)){outline:1.5px dashed rgb(32 118 197 / 70%) !important;outline-offset:4px !important}[data-ql-chosen]{outline:2px solid #2076c5 !important;outline-offset:4px !important}[data-ql-bare][data-ql-chosen]{border-radius:4px !important}[data-ql-chosen][contenteditable]{cursor:text !important;user-select:text !important;-webkit-user-select:text !important;-webkit-user-modify:read-write !important}td[data-ql-text],th[data-ql-text]{outline-offset:-1px !important}td[data-ql-chosen],th[data-ql-chosen]{outline-offset:-2px !important}[data-ql-evidence],[data-ql-evidence-missing]{cursor:not-allowed !important}";
  const ASK_CSS = "[data-ql-hover]{outline:1.5px dashed rgb(32 118 197 / 70%) !important;outline-offset:2px !important;cursor:pointer !important}[data-ql-evidence],[data-ql-evidence-missing]{cursor:pointer !important}";
  let editStyle = null;
  let editing = null, textUnits = new Map(), lockTag = null;
  const flatWords = (text) => String(text || "").replace(/\\s+/g, " ").trim();
  const inClosed = (el) => Boolean(el.closest(EDIT_CLOSED));
  // The text's own inner elements in page order; null when the page does not stand as the source says.
  const partsOf = (el, parts) => {
    const found = [];
    const read = (parent) => {
      for (const child of Array.from(parent.children)) {
        const part = parts[found.length];
        if (!part || part.tag !== child.tagName.toLowerCase()) return false;
        found.push({ el: child, fixed: part.fixed === true });
        if (part.fixed !== true && !read(child)) return false;
      }
      return true;
    };
    return read(el) && found.length === parts.length ? found : null;
  };
  const bindTexts = (units) => {
    const same = new Map();
    for (const el of document.querySelectorAll(Array.from(new Set(units.map((unit) => unit.tag))).join(",") || "[data-ql-none]")) {
      if (inClosed(el)) continue;
      const key = el.tagName.toLowerCase() + " " + flatWords(el.textContent);
      same.set(key, (same.get(key) || []).concat(el));
    }
    const bound = new Map();
    for (const unit of units) {
      const list = same.get(unit.tag + " " + unit.text) || [];
      const el = list.length === unit.of ? list[unit.nth] : null;
      const parts = el && partsOf(el, unit.parts);
      if (parts) bound.set(el, { id: unit.id, text: unit.text, parts });
    }
    return bound;
  };
  const markTexts = (units) => {
    // The text in hand may be half typed: it keeps its own words until it is kept.
    const held = editing && textUnits.get(editing.el);
    for (const el of textUnits.keys()) { el.removeAttribute("data-ql-text"); if (el.dataset.qlTab) { el.removeAttribute("tabindex"); delete el.dataset.qlTab; } }
    textUnits = bindTexts(units);
    if (held && !textUnits.has(editing.el)) textUnits.set(editing.el, held);
    for (const el of textUnits.keys()) {
      el.setAttribute("data-ql-text", "");
      if (!el.hasAttribute("tabindex") && !/^(A|BUTTON|SUMMARY)$/.test(el.tagName)) { el.setAttribute("tabindex", "0"); el.dataset.qlTab = "1"; }
    }
  };
  const unitAt = (target) => { for (let el = target instanceof Element ? target : null; el; el = el.parentElement) if (textUnits.has(el)) return el; return null; };
  const isBlock = (el) => !/^(inline|contents|none)$/.test(getComputedStyle(el).display);
  const alignOf = (el) => { const value = getComputedStyle(el).textAlign; const rtl = getComputedStyle(el).direction === "rtl"; return /center/.test(value) ? "center" : /right/.test(value) || (value === "end" && !rtl) || (value === "start" && rtl) ? "right" : "left"; };
  // A margin above a text that begins its section, or stands at the top of the page, moves nothing.
  const spaceBy = (el) => {
    const css = getComputedStyle(el), had = el.getAttribute("style"), top = el.getBoundingClientRect().top;
    el.style.setProperty("margin-top", (parseFloat(css.marginTop) || 0) + 40 + "px");
    const moved = el.getBoundingClientRect().top - top;
    if (had === null) el.removeAttribute("style"); else el.setAttribute("style", had);
    return moved > 30 ? "margin-top" : "padding-top";
  };
  const sayChosen = () => {
    if (!editing) { post({ kind: "edit-chosen", unit: null }); return; }
    const unit = textUnits.get(editing.el);
    if (!unit) return;
    const r = editing.el.getBoundingClientRect();
    const block = isBlock(editing.el), cell = /^(TD|TH|CAPTION)$/.test(editing.el.tagName);
    post({ kind: "edit-chosen", unit: unit.id, text: unit.text, align: alignOf(editing.el), space: Math.round(parseFloat(getComputedStyle(editing.el).getPropertyValue(editing.spaceBy)) || 0), spaceBy: editing.spaceBy, canAlign: block, canSpace: block && !cell, box: { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), width: Math.round(r.width), height: Math.round(r.height) } });
  };
  // A text as it was: its nodes, not a string, so an element inside keeps what the page's script gave it.
  const takeNodes = (parent) => Array.from(parent.childNodes).map((node) => ({ node, text: node.nodeType === 3 ? node.data : null, inside: node.nodeType === 1 ? takeNodes(node) : null }));
  const putNodes = (parent, taken) => { parent.replaceChildren(...taken.map(({ node, text, inside }) => { if (text !== null) node.data = text; if (inside) putNodes(node, inside); return node; })); };
  const readRuns = (parent, unit, hard) => {
    const runs = [];
    const say = (run) => { if (typeof run === "string" && typeof runs[runs.length - 1] === "string") runs[runs.length - 1] += run; else if (run !== "") runs.push(run); };
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === 3) { say(hard ? node.data : node.data.replace(/\\u00a0/g, " ")); continue; }
      if (node.nodeType !== 1) continue;
      const at = unit.parts.findIndex((part) => part.el === node);
      if (at >= 0 && unit.parts[at].fixed) say({ part: at });
      else if (at >= 0) { const inner = readRuns(node, unit, hard); if (inner.length) say({ part: at, runs: inner }); }
      else if (node.tagName === "BR") say({ line: true });
      else readRuns(node, unit, hard).forEach(say);
    }
    return runs;
  };
  // Typing leaves wrappers of the browser's own: they go, so the page reads as the source will.
  const tidy = (el, unit) => {
    for (const node of Array.from(el.querySelectorAll("*"))) {
      const part = unit.parts.find((each) => each.el === node);
      if (unit.parts.some((each) => each.fixed && each.el !== node && each.el.contains(node))) continue;
      if (!part && node.tagName !== "BR") node.replaceWith(...node.childNodes);
      else if (part && !part.fixed && !node.childNodes.length) node.remove();
    }
    el.normalize();
    const parts = [];
    const read = (parent) => { for (const child of Array.from(parent.children)) { const was = unit.parts.find((each) => each.el === child); const fixed = was ? was.fixed : true; parts.push({ el: child, fixed }); if (!fixed) read(child); } };
    read(el);
    unit.parts = parts;
  };
  const stopTyping = () => {
    const { el } = editing;
    if (!editing.typing) return;
    editing.typing = false;
    el.removeAttribute("contenteditable");
    for (const part of (textUnits.get(el) || { parts: [] }).parts) if (part.fixed) part.el.removeAttribute("contenteditable");
    const selection = getSelection();
    if (selection) selection.removeAllRanges();
  };
  const keepText = () => {
    if (!editing || !editing.typing) return;
    const { el, before, hard } = editing, unit = textUnits.get(el);
    // An empty line at the end is the browser's own room for the cursor.
    const last = el.lastChild;
    if (last && last.nodeType === 1 && last.tagName === "BR" && !unit.parts.some((part) => part.el === last)) last.remove();
    const runs = readRuns(el, unit, hard);
    const whole = unit.parts.every((part) => !part.fixed || el.contains(part.el));
    stopTyping();
    if (!whole || flatWords(el.textContent) === "" || JSON.stringify(runs) === editing.said) {
      putNodes(el, before);
      return;
    }
    const was = unit.text;
    tidy(el, unit);
    unit.text = flatWords(el.textContent);
    post({ kind: "edit-text", unit: unit.id, was, runs });
    sayChosen();
  };
  const leaveText = () => {
    if (!editing) return;
    keepText();
    editing.el.removeAttribute("data-ql-chosen");
    editing.el.removeAttribute("data-ql-bare");
    editing = null;
    sayChosen();
  };
  const chooseText = (el) => {
    if (editing && editing.el === el) return;
    leaveText();
    editing = { el, typing: false, spaceBy: spaceBy(el) };
    // Plain text gets a soft corner around it; a button or a card keeps its own.
    const css = getComputedStyle(el);
    if (/rgba\\(0, 0, 0, 0\\)|transparent/.test(css.backgroundColor) && ["Top", "Bottom"].every((side) => !(parseFloat(css["border" + side + "Width"]) > 0))) el.setAttribute("data-ql-bare", "");
    el.setAttribute("data-ql-chosen", "");
    sayChosen();
  };
  const typeIn = (el) => {
    chooseText(el);
    if (editing.typing) return;
    const unit = textUnits.get(el), hard = /\\u00a0/.test(el.textContent);
    Object.assign(editing, { typing: true, hard, before: takeNodes(el), said: JSON.stringify(readRuns(el, unit, hard)) });
    for (const part of unit.parts) if (part.fixed) part.el.setAttribute("contenteditable", "false");
    el.setAttribute("contenteditable", "true");
  };
  const typeAtEnd = (el) => {
    typeIn(el);
    el.focus({ preventScroll: true });
    const range = document.createRange(), selection = getSelection();
    range.selectNodeContents(el);
    range.collapse(false);
    if (selection) { selection.removeAllRanges(); selection.addRange(range); }
  };
  const undoTyping = () => { if (editing && editing.typing) { const { el, before } = editing; stopTyping(); putNodes(el, before); } };
  const dropLock = () => { if (lockTag) { lockTag.remove(); lockTag = null; } };
  // A picture from the records says why it stays as it is.
  const showLock = (el) => {
    if (lockTag && lockTag.owner === el) return;
    dropLock();
    const r = el.getBoundingClientRect();
    lockTag = document.createElement("div");
    lockTag.owner = el;
    lockTag.setAttribute("aria-hidden", "true");
    lockTag.setAttribute("data-ql-bridge-ui", "1");
    lockTag.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex:none"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>From the records';
    lockTag.style.cssText = "position:absolute;z-index:2147483647;pointer-events:none;display:flex;align-items:center;gap:5px;padding:3px 8px;border-radius:6px;background:#1f2937;color:#fff;font:500 12px/1.35 system-ui,sans-serif;white-space:nowrap;left:" + Math.round(r.left + scrollX + 8) + "px;top:" + Math.round(r.top + scrollY + 8) + "px";
    document.documentElement.appendChild(lockTag);
  };
  let editOn = false, editAt = null, later = null;
  addEventListener("DOMContentLoaded", () => { if (later) { const said = later; later = null; setEdit(said); } });
  // The mode says it again with every change of the App's: only another source or another state is news.
  // Heard while the page is still arriving, it waits: a text that is not there yet could not be found again.
  const setEdit = (data) => {
    if (document.readyState === "loading") { later = data; return; }
    const on = data.on === true;
    if (!on && editOn) leaveText();
    if (on && data.at !== editAt && Array.isArray(data.units)) { editAt = data.at; markTexts(data.units); }
    if (on === editOn) return;
    editOn = on;
    if (on) {
      editStyle = document.createElement("style");
      editStyle.setAttribute("data-ql-bridge-ui", "1");
      editStyle.textContent = EDIT_CSS + (commenting() ? ASK_CSS : "");
      (document.head || document.documentElement).appendChild(editStyle);
      if (typeof data.choose === "string") chooseById(data.choose);
      return;
    }
    editAt = null;
    asking = false;
    unhover();
    markTexts([]);
    editStyle.remove();
    dropLock();
    snapSoon();
  };
  const setLook = ({ unit, property, value }) => {
    if (!["text-align", "margin-top", "padding-top"].includes(property)) return;
    for (const [el, each] of textUnits) if (each.id === unit) { el.style.setProperty(property, String(value)); if (editing && editing.el === el) sayChosen(); }
  };
  const chooseById = (id) => { for (const [el, unit] of textUnits) if (unit.id === id) { chooseText(el); return; } };
  // A press that chooses a place to comment on, until it is let go: the marks below take it from here.
  let asking = false;
  const commenting = () => marking && selecting;
  const asksHere = (event, el) => event.button === 0 && commenting() && (!el || addNext || (event.shiftKey && chosen.length > 0));
  // While the page is edited its own controls rest: a button is a text here, a link leads nowhere.
  const restPage = (event) => {
    if (!editOn) return;
    const el = unitAt(event.target);
    if (event.type === "pointerdown" && asksHere(event, el)) { asking = true; leaveText(); }
    if (asking) return;
    if (event.type === "click") trailingPointer = false;
    event.stopImmediatePropagation();
    if (event.type === "pointerdown") {
      if (event.button !== 0) return;
      if (el) typeIn(el);
      else leaveText();
      return;
    }
    if (event.type === "click" || event.type === "submit" || event.type === "dblclick" || event.type === "auxclick") event.preventDefault();
    if (event.type === "dragstart" || (event.type === "mousedown" && !el)) event.preventDefault();
    if (event.type === "click" && el && editing && editing.el === el && document.activeElement !== el) typeAtEnd(el);
  };
  for (const name of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "auxclick", "submit", "dragstart", "touchstart", "touchend"]) addEventListener(name, restPage, { capture: true, passive: false });
  addEventListener("pointermove", (event) => {
    if (!editOn) return;
    const picture = event.target instanceof Element ? event.target.closest("[data-ql-evidence],[data-ql-evidence-missing]") : null;
    if (picture) showLock(picture); else dropLock();
    if (commenting() && !asking) hoverPlace(unitAt(event.target) && !addNext ? null : event.target);
  }, true);
  addEventListener("pointerout", (event) => { if (!event.relatedTarget) dropLock(); }, true);
  // Leaving the page for the App's tools keeps the words; the text stays chosen for alignment and space.
  addEventListener("blur", () => { if (editOn) keepText(); });
  addEventListener("focusin", (event) => { if (editOn && !(editing && editing.typing)) { const el = unitAt(event.target); if (el === event.target && el) chooseText(el); } });
  const insertWords = (text) => document.execCommand("insertText", false, text);
  addEventListener("keydown", (event) => {
    if (!editOn || event.isComposing) return;
    const typing = Boolean(editing && editing.typing);
    // A control or a picture the keyboard stands on is commented on the way a text is typed in.
    if (event.key === "Enter" && !editing && commenting()) { const at = deepActive(); if (at && at !== document.body) { event.preventDefault(); event.stopImmediatePropagation(); const r = at.getBoundingClientRect(); spot(at, r.left + scrollX, r.top + scrollY, event.shiftKey); return; } }
    if (event.key === "Escape" && editing) { event.preventDefault(); event.stopImmediatePropagation(); if (typing) undoTyping(); else leaveText(); return; }
    if (event.key === "Enter" && !(typing && event.shiftKey) && editing) { event.preventDefault(); event.stopImmediatePropagation(); if (typing) keepText(); else typeAtEnd(editing.el); return; }
    // The App's own letters (zoom, feedback) rest while the page is edited.
    if (!typing) { if (event.key.length === 1) event.stopImmediatePropagation(); return; }
    // A button or a summary would take the space key for a press.
    if (event.key === " " && editing.el.closest("button,summary")) { event.preventDefault(); insertWords(" "); }
    event.stopImmediatePropagation();
  }, true);
  addEventListener("keyup", (event) => { if (editOn && editing && editing.typing) { event.stopImmediatePropagation(); if (event.key === " " && editing.el.closest("button,summary")) event.preventDefault(); } }, true);
  addEventListener("beforeinput", (event) => {
    if (!editOn || !editing || !editing.typing) return;
    if (/^(format|insertParagraph|insertOrderedList|insertUnorderedList|insertHorizontalRule|insertFromDrop|deleteByDrag|insertLink)/.test(event.inputType)) event.preventDefault();
  }, true);
  addEventListener("paste", (event) => {
    if (!editOn || !editing || !editing.typing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    insertWords(String((event.clipboardData && event.clipboardData.getData("text/plain")) || "").replace(/\\s+/g, " ").slice(0, 4000));
  }, true);
  const onEditMessage = (data) => {
    if (data.kind === "edit-look") { setLook(data); return true; }
    if (data.kind === "edit-ask") {
      if (editing && commenting()) { const { el } = editing; leaveText(); choose(el, el.getBoundingClientRect().top + scrollY, false); }
      return true;
    }
    if (data.kind === "edit-keep") { keepText(); post({ kind: "edit-kept" }); return true; }
    return false;
  };
`
