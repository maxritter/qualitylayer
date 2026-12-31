import { PAGE_PAINT } from "../core/artifact/page-paint.ts"
import { SET_PAGE_THEME } from "../core/artifact/page-theme.ts"
import { STATE_NAME_MAX } from "../core/artifact/states.ts"
import { inCode } from "../core/text-boundaries.ts"

/**
 * The theme as ArtifactPageFrame gives it to the page, as soon as the root exists and before the page's
 * own scripts. The root may not exist yet at this point.
 */
export function themeSignalsScript(theme: "light" | "dark"): string {
  return `(() => { const set = () => { if (!document.documentElement) return false; ${SET_PAGE_THEME}(${inCode(theme)}); return true }; if (!set()) { const watch = new MutationObserver(() => { if (set()) watch.disconnect() }); watch.observe(document, { childList: true }) } })()`
}

export function readySelectorScript(waitFor: string): string {
  return `(() => { const selector = ${inCode(waitFor)} || document.querySelector('meta[name="ql:ready-selector"]')?.content; if (!selector) return true; if (selector.length > 512) return false; try { const e = document.querySelector(selector); return !!e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0 && getComputedStyle(e).visibility !== 'hidden'; } catch (_) { return false; } })()`
}

/** Whether the page stands on a light ground, or writes in dark ink on none of its own. */
export const LIGHT_GROUND_SCRIPT = `(() => {
  const paint = document.createElement("canvas").getContext("2d");
  if (!paint || !document.body) return false;
  const read = color => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = color; paint.fillRect(0, 0, 1, 1); return paint.getImageData(0, 0, 1, 1).data; };
  const bright = rgb => (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  for (const el of [document.body, document.documentElement]) {
    const css = getComputedStyle(el);
    if (css.backgroundImage !== "none") return false;
    const own = read(css.backgroundColor);
    if (own[3] > 200) return bright(own) > 0.6;
  }
  return bright(read(getComputedStyle(document.body).color)) < 0.4;
})()`

export const VISIBLE_CONTENT_SCRIPT = `${PAGE_PAINT}().shows`

/** Where the page's content ends: its text, pictures and controls, and boxes with a look of their own. */
export const CONTENT_END_SCRIPT = `(() => {
  let end = 0;
  const reach = (box) => { if (box.width > 0 && box.height > 0) end = Math.max(end, box.bottom + scrollY); };
  const words = document.createRange();
  const drawnBefore = (el, part) => !/^(none|normal|""|'')$/.test(getComputedStyle(el, part).content);
  const read = (root) => {
    for (const node of root.childNodes) {
      if (node.nodeType === 3 && node.textContent.trim() !== "") { words.selectNodeContents(node); reach(words.getBoundingClientRect()); }
      if (node.nodeType !== 1) continue;
      const css = getComputedStyle(node);
      if (css.display === "none" || css.opacity === "0") continue;
      if (css.visibility !== "hidden") {
        const box = node.getBoundingClientRect();
        const leaf = node.childElementCount === 0 && !node.shadowRoot && node.textContent.trim() === "";
        const drawn = parseFloat(css.borderBottomWidth) > 0 || css.boxShadow !== "none" || css.backgroundImage !== "none" || !/^(transparent|rgba\\(.*, 0\\))$/.test(css.backgroundColor);
        if (leaf || drawnBefore(node, "::before") || drawnBefore(node, "::after") || (drawn && box.height < innerHeight * 0.9)) reach(box);
      }
      if (node.shadowRoot) read(node.shadowRoot);
      read(node);
    }
  };
  if (document.body) read(document.body.parentNode);
  return end;
})()`

export function targetBoxScript(width: number, section: string, crop: string): string {
  return `(() => {
    const want = ${inCode(section)}
    const root = document.documentElement
    const crop = ${inCode(crop)}
    if (crop) { const el = document.querySelector(crop); if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height } : null }
    if (want === "") return { x: 0, y: 0, w: Math.max(root.scrollWidth, ${width}), h: root.scrollHeight }
    const ids = [...document.querySelectorAll("[id]")].filter(n => n.id === want)
    const matches = ids.length ? ids : [...document.querySelectorAll("[data-screen-label]")].filter(e => e.getAttribute("data-screen-label") === want)
    if(matches.length>1)return "ambiguous"
    const el = matches[0]
    if (!el) return null
    for (let node=el;node;node=node.parentElement) {
      if(node.hasAttribute("data-ql-state-off"))node.removeAttribute("data-ql-state-off")
    }
    const shown = () => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
    for (let node = el; !shown() && node; node = node.parentElement) {
      const tab = node.id ? document.querySelector('[role="tab"][aria-controls="' + CSS.escape(node.id) + '"]') : null
      if (tab instanceof HTMLElement) tab.click()
      if (node instanceof HTMLDetailsElement) node.open = true
      if (!shown() && node.hidden) node.hidden = false
    }
    if (!shown()) return "hidden"
    const r = el.getBoundingClientRect()
    return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }
  })()`
}

export function decodeAssetsScript(
  section: string,
  timeoutMs: number,
  finishAnimations: boolean,
): string {
  return `(async () => {
    const want = ${inCode(section)};
    const scope = want ? document.getElementById(want) ?? [...document.querySelectorAll('[data-screen-label]')].find(e => e.getAttribute('data-screen-label') === want) : document.body;
    if (!scope) return false;
    if (want) scope.scrollIntoView({ block: 'start', inline: 'nearest' });
    const images = [...scope.querySelectorAll('img')].filter(image => {
      if (!image.getAttribute('src') && !image.getAttribute('srcset')) return false;
      for (let node=image;node;node=node.parentElement) { const s=getComputedStyle(node); if (s.display==='none'||s.visibility==='hidden') return false; }
      return true;
    });
    for (const image of images) image.loading = 'eager';
    let timer;
    try {
      const ready = await Promise.race([Promise.all(images.map(image => image.decode())).then(() => true, () => false), new Promise(resolve => { timer=setTimeout(() => resolve(false), ${timeoutMs}); })]);
      if (!ready) return false;
      if (${finishAnimations}) for (const animation of document.getAnimations()) {
        if (animation.effect?.getTiming().iterations !== Infinity) { try { animation.finish(); } catch (_) {} }
      }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return true;
    } finally { clearTimeout(timer); }
  })()`
}

export const RENDERED_DOM_SCRIPT = `(() => {
  const copy = document.documentElement.cloneNode(true);
  const originals = [document.documentElement, ...document.documentElement.querySelectorAll('*')];
  const copies = [copy, ...copy.querySelectorAll('*')];
  originals.forEach((element, index) => {
    const clone = copies[index], style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0 || (element instanceof HTMLElement && style.display !== 'contents' && element.getClientRects().length === 0)) clone.setAttribute('hidden', '');
    if (element instanceof HTMLInputElement) { clone.setAttribute('value', element.value); clone.toggleAttribute('checked', element.checked); }
    if (element instanceof HTMLOptionElement) clone.toggleAttribute('selected', element.selected);
    if (element instanceof HTMLTextAreaElement) clone.textContent = element.value;
    if (element instanceof HTMLStyleElement && element.sheet) {
      // Rules a script added or took away show in the live sheet only, never in the element's text. The
      // text stays wherever it can: a rule read back from the sheet loses shorthands that use var().
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(element.textContent);
      const rules = list => [...list.cssRules].map(rule => rule.cssText);
      const written = new Set(rules(sheet)), live = rules(element.sheet), at = live.findIndex(rule => written.has(rule));
      const added = live.filter(rule => !written.has(rule)), before = at < 0 ? [] : live.slice(0, at);
      if (element.sheet.disabled) clone.textContent = '';
      else if ([...written].some(rule => !live.includes(rule))) clone.textContent = live.join('\\n');
      else if (added.length) clone.textContent = [...before, element.textContent, ...added.filter(rule => !before.includes(rule))].join('\\n');
    }
  });
  for (const sheet of document.adoptedStyleSheets.filter(sheet => !sheet.disabled)) {
    const style = document.createElement('style');
    if (sheet.media.mediaText) style.media = sheet.media.mediaText;
    style.textContent = [...sheet.cssRules].map(rule => rule.cssText).join('\\n');
    (copy.querySelector('head') ?? copy).append(style);
  }
  return copy.outerHTML;
})()`

export const PDF_IMAGE_PAGES_SCRIPT = `(() => {
  const sheets = [...document.querySelectorAll('[data-export-image-page]')];
  const style = document.createElement('style'); let css = '';
  for (const [index, sheet] of sheets.entries()) {
    const box = sheet.getBoundingClientRect(), width = Math.ceil(box.width), height = Math.ceil(box.height);
    if (width < 1 || width > 8000 || height < 1 || height > 18500) return false;
    const name = 'exportImage' + index; sheet.style.page = name;
    css += '@page ' + name + '{size:' + width + 'px ' + height + 'px;margin:0}';
  }
  style.textContent = css; document.head.append(style); return sheets.length > 0;
})()`

/** Show one declared state: the asked one, else the section's own or the page's first
 * (`core/artifact/states.ts`). False when an asked state is not on the page. */
export function selectStateScript(state?: string, section = ""): string {
  return `(() => {
    const want = ${inCode(state ?? "")}, section = ${inCode(section)}
    const name = n => n.getAttribute("data-ql-state").trim().replace(/\\s+/g, " ").slice(0, ${STATE_NAME_MAX})
    const nodes = [...document.querySelectorAll("[data-ql-state]")].filter(name)
    const part = section && (document.getElementById(section) ?? [...document.querySelectorAll("[data-screen-label]")].find(e => e.getAttribute("data-screen-label") === section))
    const owner = part && part.closest("[data-ql-state]")
    const shown = want || (owner && name(owner)) || (nodes[0] && name(nodes[0]))
    let found = !want
    for (const n of nodes) {
      const selected = name(n) === shown
      n.hidden = !selected
      if (selected) { found = true; n.removeAttribute("data-ql-state-off") }
      else n.style.setProperty("display", "none", "important")
    }
    return found
  })()`
}
