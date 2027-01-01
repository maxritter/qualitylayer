// The parts of the frame's bridge (artifact-bridge.ts) for a page the App shows at its full length
// inside its own scroller: the page's own height, its headings, where saved comments stand after a
// redraw, and the parts that lead to their code. Each is source text the bridge takes in, using its `post`,
// `flat` and `owned`.

/**
 * How tall the page is. A frame that grows to the page's height stretches every part as tall as the
 * window, which asks for a taller frame, without end. A page caught doing that, or shown at its full
 * length, gets the heights of an ordinary window instead. One whose script still sizes it by its frame
 * keeps that window and scrolls inside it; one that creeps is stopped after forty steps.
 */
export const PAGE_HEIGHT = `
  const WINDOW_HEIGHT = 800;
  let full = false, fitting = false, chased = 0, resizedAt = 0, held = 0, floor = 0, shrunk = 0, told = null;
  const pinWindowHeights = () => {
    const px = (value) => value.replace(/(-?\\d*\\.?\\d+)[dsl]?v(?:h|b|max)\\b/gi, (unit, n) => Math.round(Number(n) * (/max$/i.test(unit) ? Math.max(innerWidth, WINDOW_HEIGHT) : WINDOW_HEIGHT)) / 100 + "px");
    const fix = (style) => { for (const name of Array.from(style)) { const value = style.getPropertyValue(name), kept = px(value); if (kept !== value) style.setProperty(name, kept, style.getPropertyPriority(name)); } };
    const rules = (list) => { for (const rule of Array.from(list)) { if (rule.style) fix(rule.style); if (rule.cssRules) rules(rule.cssRules); } };
    for (const sheet of [...Array.from(document.styleSheets || []), ...Array.from(document.adoptedStyleSheets || [])]) { try { rules(sheet.cssRules); } catch (_) {} }
    for (const el of Array.from(document.querySelectorAll("[style]"))) if (el.style) fix(el.style);
    // Percent heights start at the root, which is as tall as the frame.
    const root = document.documentElement;
    if (root.style && root.style.setProperty) root.style.setProperty("height", "auto", "important");
    fitting = true;
  };
  const pageHeight = () => {
    const root = document.documentElement, body = document.body, wide = innerWidth, view = innerHeight;
    const drawn = () => Math.max(root.scrollHeight, body ? body.scrollHeight : 0);
    const over = () => root.scrollHeight > innerHeight + 1;
    const now = Date.now(), resized = told && view !== told.view;
    if (told && told.wide !== wide) { chased = 0; held = 0; floor = 0; shrunk = 0; }
    // The frame had caught up, and the page is taller than it again. However long a tall frame takes to
    // draw, a page that grew with it did so because of it; one that grew much later did not.
    else if (told && view >= told.height - 1 && over()) {
      chased = resized || now - resizedAt < 1500 ? chased + 1 : 1;
      if (chased === 2 || chased === 6) {
        try { pinWindowHeights(); } catch (_) {}
        if (drawn() > view * 1.5) held = WINDOW_HEIGHT;
      }
      if (chased >= 40) held = told.height;
    }
    if (resized) resizedAt = now;
    let height = drawn();
    if (held) height = held;
    // A root as tall as its frame hides that the page needs less: its parts say it. A height that comes
    // back as soon as the frame shrank holds something the parts do not count, so the page stays that tall.
    else if (fitting && !over() && body) {
      const needs = Math.max(Math.ceil(root.getBoundingClientRect().height), body.scrollHeight);
      height = Math.max(needs, floor);
    }
    if (fitting && told) {
      if (height < told.height) shrunk = told.height;
      else if (height > told.height && height === shrunk && view !== told.view) { floor = height; shrunk = 0; }
    }
    told = { wide, view, height };
    return height;
  };
  const showFull = (on) => { if (on === full) return; full = on; if (on) { try { pinWindowHeights(); } catch (_) {} } };
`

/**
 * The page's own headings, for the App's list of sections, and the way to the one that was chosen; only
 * for a page shown at its full length.
 */
export const PAGE_HEADINGS = `
  let headed = [];
  const headings = () => {
    const out = [];
    headed = [];
    for (const el of Array.from(document.querySelectorAll("h1,h2,h3"))) {
      if (out.length >= 60) break;
      if (!el.getBoundingClientRect || (el.closest && el.closest("[data-ql-bridge-ui]"))) continue;
      const r = el.getBoundingClientRect(), text = flat(el.textContent, 120);
      if (!text || !r.width || !r.height) continue;
      out.push({ text, level: Number(el.tagName.slice(1)), top: Math.round(r.top + scrollY) });
      headed.push(el);
    }
    return out;
  };
  // The App scrolled to a heading it was told of: the keyboard goes on from there too.
  const focusHeading = (at) => {
    const el = headed[at];
    if (!el || !el.isConnected) return;
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    el.focus({ preventScroll: true });
  };
`

/**
 * Where saved comments stand on the page as it is now. A redraw moves things: a comment is found by its
 * element's id, then by the same words on the same kind of element, then by its section. A diagram pin
 * is found only by its authored scope and source node ID. The answer comes again whenever the page's layout moves one.
 */
export const PAGE_PLACES = `
  let asked = [], answered = "";
  const every = (selector) => { try { return selector ? Array.from(document.querySelectorAll(selector)).filter((el) => !(el.closest && el.closest("[data-ql-bridge-ui]"))) : []; } catch (_) { return []; } };
  const nearest = (found, y) => found.map((el) => ({ el, far: Math.abs(el.getBoundingClientRect().top + scrollY - y) })).sort((a, b) => a.far - b.far)[0]?.el;
  const words = (text) => flat(text, 120).toLowerCase();
  // Mermaid's SVG ids include a render counter. Read the source ID that the renderer recorded
  // on the node, within one authored diagram or the unnamed diagram in one authored section.
  const diagramScope = (diagram) => {
    if (diagram.id) return "id:" + diagram.id;
    const owner = diagram.parentElement?.closest("[id]");
    return owner ? "in:" + owner.id : "page";
  };
  const diagramNodeOf = (raw) => {
    const node = closestDeep(raw, DIAGRAM_NODE);
    return node && node.closest(DIAGRAM) ? node : null;
  };
  const nodeLabel = (el) => {
    const label = el.querySelector(".label.name, .label-group") || el.querySelector(".label");
    return flat(label?.querySelector(".row")?.textContent || label?.textContent || el.textContent, 120) || el.getAttribute("data-ql-part");
  };
  const diagramTarget = (node) => {
    const diagram = diagramScope(node.closest(DIAGRAM)), id = node.getAttribute("data-ql-part");
    return { diagramNode: { diagram, node: id }, tag: "g", text: nodeLabel(node) };
  };
  const diagramScopes = () => {
    const byName = new Map();
    for (const diagram of every(DIAGRAM)) {
      const key = diagramScope(diagram);
      byName.set(key, byName.has(key) ? null : diagram);
    }
    return byName;
  };
  const findDiagramNode = ({ diagram, node }, byName) => {
    const scope = byName.get(diagram);
    if (!scope) return null;
    const found = Array.from(scope.querySelectorAll(DIAGRAM_NODE)).filter((el) => el.getAttribute("data-ql-part") === node);
    return found.length === 1 ? { how: "element", el: found[0], scope } : null;
  };
  const standsAt = (place, byName) => {
    const target = place.target || {}, y = Number(place.y) || 0;
    if (target.diagramNode) return findDiagramNode(target.diagramNode, byName);
    const byId = target.id && document.getElementById(target.id);
    if (byId) return { how: "element", el: byId };
    const byTest = target.testId && nearest(every('[data-testid="' + CSS.escape(target.testId) + '"]'), y);
    if (byTest) return { how: "element", el: byTest };
    const said = words(target.text || place.quote);
    if (said) {
      const same = (list) => nearest(list.filter((el) => words(owned(el)) === said), y);
      const el = same(every(target.selector)) || same(every(target.tag)) || same(every("h1,h2,h3,h4,h5,h6,p,li,td,th,dt,dd,button,a,label,summary,figcaption,span,strong"));
      if (el) return { how: "element", el };
      // Marked words inside a longer passage: the smallest element that still holds them.
      const holds = place.quote ? every("p,li,td,th,dt,dd,h1,h2,h3,h4,h5,h6,blockquote,figcaption").filter((each) => flat(each.textContent, 5000).toLowerCase().includes(words(place.quote))) : [];
      if (holds.length) return { how: "element", el: holds.sort((a, b) => a.textContent.length - b.textContent.length)[0] };
    }
    // A picture has no words: a name of its own that only it carries.
    const named = /[.#[]/.test(target.selector || "") ? every(target.selector) : [];
    if (!said && named.length === 1) return { how: "element", el: named[0] };
    const section = place.section && every("[data-screen-label]").find((el) => el.getAttribute("data-screen-label") === place.section);
    const heading = !section && place.section && every("h1,h2,h3").find((el) => words(el.textContent) === words(place.section));
    if (section || heading) return { how: "section", el: section || heading };
    return null;
  };
  const answerPlaces = () => {
    if (!asked.length) return;
    const byName = asked.some((place) => place.target?.diagramNode) ? diagramScopes() : null;
    const places = asked.map((place) => {
      const found = standsAt(place, byName);
      if (!found) return { key: place.key, how: "gone" };
      // In a part that is not shown right now: where that part begins.
      let el = found.el, r = el.getBoundingClientRect(), hidden = false;
      while (!r.width && !r.height && el.parentElement) { hidden = true; el = el.parentElement; r = el.getBoundingClientRect(); }
      // A diagram may scroll within the page. Put the pin on the visible portion of the node.
      if (found.scope && !hidden) {
        const clip = found.scope.getBoundingClientRect();
        const left = Math.max(r.left, clip.left), right = Math.min(r.right, clip.right);
        hidden = right <= left;
        if (!hidden) r = { left, top: r.top, width: right - left, height: r.height };
      }
      return Object.assign({ key: place.key, how: found.how, x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), width: Math.round(r.width), height: Math.round(r.height) }, hidden ? { hidden: true } : {});
    });
    const text = JSON.stringify(places);
    if (text === answered) return;
    answered = text;
    post({ kind: "located", places });
  };
  const locate = (places) => { asked = Array.isArray(places) ? places.filter((p) => p && typeof p.key === "string").slice(0, 200) : []; answered = ""; try { answerPlaces(); } catch (_) {} };
`

/**
 * The way from a part of the page to the code behind it (`data-ql-code="<path>"`, core/stop/code-marks.ts):
 * the page says which files it names and where. The App answers with those its change holds, and only
 * their parts can be opened, by a click or Enter; any other path stays a plain part of the page.
 */
export const CODE_LINKS = `
  const CODE_OPENS = "data-ql-code-opens";
  let codePaths = [], codeStyle = null, codeTag = null;
  const codeOf = (el) => flat(el.getAttribute("data-ql-code"), 400);
  const codeParts = () => Array.from(document.querySelectorAll("[data-ql-code]")).slice(0, 200);
  const offerCode = () => {
    if (!codeStyle) return;
    for (const el of codeParts()) {
      const opens = codePaths.includes(codeOf(el));
      if (opens === el.hasAttribute(CODE_OPENS)) continue;
      if (!opens) {
        for (const name of el.getAttribute(CODE_OPENS).split(" ")) if (name) el.removeAttribute(name);
        el.removeAttribute(CODE_OPENS);
        continue;
      }
      // A row or a list item keeps the role its table or list needs.
      const added = el.matches("a[href],button") ? {} : el.matches("[role],tr,td,th,li") ? { tabindex: "0" } : { tabindex: "0", role: "link" };
      for (const name in added) el.setAttribute(name, added[name]);
      el.setAttribute(CODE_OPENS, Object.keys(added).join(" "));
    }
  };
  const codePlaces = () => {
    offerCode();
    const found = new Map();
    for (const el of codeParts()) {
      const path = codeOf(el);
      if (!path) continue;
      // In a part that is not shown right now: where that part begins.
      let at = el, r = at.getBoundingClientRect();
      const shown = r.width > 0 || r.height > 0;
      while (!r.width && !r.height && at.parentElement) { at = at.parentElement; r = at.getBoundingClientRect(); }
      const known = found.get(path);
      if (!known || (shown && !known.shown)) found.set(path, { path, top: Math.round(r.top + scrollY), shown, el });
    }
    return Array.from(found.values());
  };
  const setCodePaths = (paths) => {
    codePaths = Array.isArray(paths) ? paths.filter((path) => typeof path === "string") : [];
    if (codePaths.length && !codeStyle) {
      codeStyle = document.createElement("style");
      codeStyle.setAttribute("data-ql-bridge-ui", "1");
      codeStyle.textContent = "[" + CODE_OPENS + "]{cursor:pointer}[" + CODE_OPENS + "]:hover,[" + CODE_OPENS + "]:focus-visible{outline:2px solid #2076c5;outline-offset:3px}";
      (document.head || document.documentElement).appendChild(codeStyle);
    }
    offerCode();
  };
  /** The part an event opens: none for a control inside it, which keeps its own click. */
  const codePartOf = (event) => {
    const el = event.target && event.target.closest ? event.target.closest("[" + CODE_OPENS + "]") : null;
    const control = el && event.target.closest("a[href],button,input,select,textarea,label,summary,[role=button],[role=tab]");
    return control && control !== el && el.contains(control) ? null : el;
  };
  const tagCode = (event) => {
    const el = codePartOf(event);
    if (!el) { if (codeTag) codeTag.style.display = "none"; return; }
    if (!codeTag) {
      codeTag = document.createElement("div");
      codeTag.setAttribute("data-ql-bridge-ui", "1");
      codeTag.setAttribute("aria-hidden", "true");
      codeTag.style.cssText = "position:absolute;z-index:2147483646;pointer-events:none;transform:translateX(-100%);padding:3px 9px;border-radius:6px;background:#2076c5;color:#fff;font:500 12px/1.4 system-ui,sans-serif;white-space:nowrap";
      document.body.appendChild(codeTag);
    }
    const r = el.getBoundingClientRect();
    codeTag.textContent = "Code · " + codeOf(el).split("/").pop();
    codeTag.style.display = "block";
    codeTag.style.left = Math.round(r.right + scrollX - 6) + "px";
    codeTag.style.top = Math.round(r.top + scrollY + 6) + "px";
  };
  for (const name of ["mouseover", "focusin"]) addEventListener(name, tagCode);
  // Off the page altogether; from one part to the next the lines above say it.
  for (const name of ["mouseout", "focusout"]) addEventListener(name, (event) => { if (codeTag && !event.relatedTarget) codeTag.style.display = "none"; });
  const openCode = (event) => {
    const el = event.defaultPrevented ? null : codePartOf(event);
    const words = getSelection && getSelection();
    if (!el || (event.type === "click" && words && !words.isCollapsed)) return;
    event.preventDefault();
    post({ kind: "code", path: codeOf(el) });
  };
  addEventListener("click", (event) => { if (!(event.button > 0)) openCode(event); });
  addEventListener("keydown", (event) => { if (event.key === "Enter") openCode(event); });
  const focusCode = (path) => { const at = codePlaces().find((place) => place.path === path); if (at) at.el.focus({ preventScroll: true }); };
`

/**
 * A window the page opens over itself: a dialog, or a layer fixed over everything. The page's own window
 * is as tall as the page, so such a layer would stand in the middle of the page, often far from what the
 * person sees. It goes into the part that is in view, which the browser knows even across the sandbox.
 */
export const PAGE_WINDOWS = `
  const MODAL = "dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]";
  const SET = ["top", "bottom", "height", "max-height", "margin-top", "margin-bottom"];
  const placedWindows = new Map();
  const layers = () => {
    const found = new Set();
    for (const el of [...document.querySelectorAll(MODAL), ...Array.from(document.body ? document.body.children : []).slice(0, 2048)]) {
      if (el.hasAttribute("data-ql-bridge-ui") || !el.getClientRects().length) continue;
      const css = getComputedStyle(el);
      if (css.position === "fixed" && css.visibility !== "hidden" && (el.matches(MODAL) || el.offsetHeight >= innerHeight - 2)) found.add(el);
    }
    return found;
  };
  const unplace = (el) => { for (const [name, [value, rank]] of placedWindows.get(el)) { if (value) el.style.setProperty(name, value, rank); else el.style.removeProperty(name); } placedWindows.delete(el); };
  const place = (el, view) => {
    if (placedWindows.has(el)) unplace(el);
    const fills = el.offsetHeight >= innerHeight - 2, room = fills ? view.height : Math.max(120, view.height - 32);
    placedWindows.set(el, SET.map((name) => [name, [el.style.getPropertyValue(name), el.style.getPropertyPriority(name)]]));
    const set = (name, value) => el.style.setProperty(name, value, "important");
    set("margin-top", "0"); set("margin-bottom", "0"); set("bottom", "auto");
    if (fills) set("height", Math.round(room) + "px");
    else if (el.offsetHeight > room) set("max-height", Math.round(room) + "px");
    set("top", "0");
    // What a transform of its own still moves it by is taken off again.
    const at = el.getBoundingClientRect(), want = view.top + Math.max(0, (view.height - at.height) / 2);
    set("top", Math.round(want - at.top) + "px");
  };
  const showWindows = () => {
    const open = layers();
    for (const el of Array.from(placedWindows.keys())) if (!open.has(el)) unplace(el);
    if (!open.size || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((seen) => {
      io.disconnect();
      const view = seen[seen.length - 1].intersectionRect;
      if (view.height < 1 || view.height >= innerHeight - 1) return;
      for (const el of open) if (el.isConnected && !placedWindows.has(el)) place(el, view);
    });
    io.observe(document.documentElement);
  };
  // Called with the page's other watchers, once it has a body.
  const watchWindows = (observer) => observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["open", "hidden", "aria-hidden", "aria-modal"] });
  let looking = false;
  const lookForWindows = () => { if (looking) return; looking = true; setTimeout(() => { looking = false; showWindows(); }, 0); };
  for (const name of ["click", "keyup", "close", "cancel"]) addEventListener(name, lookForWindows, true);
`
