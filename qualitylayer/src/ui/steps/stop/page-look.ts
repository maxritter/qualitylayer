// Makes a drawn page part of the App around it, in every theme. The App has the title, the line and the
// rows of proof around the page already, so the page's own margins and ground would show it as a slab in
// the middle. In the App's frame the page therefore stands on the App's ground, begins at the App's
// column and gets the theme's colours for the variables `artifact new` gave it. A page that cannot be
// read on that ground (made for light only, or on a colour of its own) becomes a card with its own
// ground instead. The file is never changed; only what is outermost gives way, never what is drawn in it.

import { type RefObject, useLayoutEffect, useRef, useState } from "react"

/**
 * How far the frame reaches past the column on every side, so a focus ring or a shadow at the page's
 * edge is not cut off. The page gets the same as its margin, so its content stands on the column.
 */
export const PAGE_BLEED = 12

/** The page's variables (page.html.tmpl) and the App's token each takes its colour from. */
const TOKENS = {
  "--page-ground": "--ql-bg",
  "--page-text": "--ql-text",
  "--page-muted": "--ql-text-muted",
  "--page-line": "--ql-border",
  "--page-soft": "--ql-surface-2",
  "--page-accent": "--ql-accent",
  "--page-on-accent": "--ql-text-on-accent",
  "--page-new": "--ql-accent-soft",
  "--page-good": "--ql-pass",
  "--page-bad": "--ql-danger",
} as const

export type PageLook = Record<keyof typeof TOKENS, string>

function lookOf(el: Element): PageLook {
  const style = getComputedStyle(el)
  const read = Object.entries(TOKENS).map(([name, token]) => [
    name,
    style.getPropertyValue(token).trim(),
  ])
  return Object.fromEntries(read) as PageLook
}

/**
 * The App's look where the page stands, read again when the person changes the theme. A page is loaded
 * with the `first` one and hears of every other: a changed document would load again and lose what was
 * clicked in it.
 */
export function usePageLook(box: RefObject<HTMLElement | null>): {
  look: PageLook
  first: PageLook
} | null {
  const [look, setLook] = useState<PageLook | null>(null)
  useLayoutEffect(() => {
    const read = () => {
      if (box.current === null) return
      const next = lookOf(box.current)
      setLook((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
    }
    read()
    const themed = new MutationObserver(read)
    themed.observe(document.documentElement, { attributes: true })
    return () => themed.disconnect()
  }, [box])
  const first = useRef<PageLook | null>(null)
  first.current ??= look
  return look === null || first.current === null ? null : { look, first: first.current }
}

// Runs inside the frame, before its first paint and with each look the App sends (`look` in the mode
// message). It marks elements with `data-ql-fit` and styles the marks, so taking the marks off shows the
// page as it was drawn, to be judged again. Its answer is the column the rows of proof go on in.
const SCRIPT = `(first) => {
  const BLEED = ${PAGE_BLEED}, FIT = "data-ql-fit";
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!paint) return;
  const root = document.documentElement;
  const sheet = document.createElement("style");
  sheet.setAttribute("data-ql-bridge-ui", "1");
  sheet.textContent =
    "html[" + FIT + "]{background:var(--ql-fit-ground)!important}" +
    "[" + FIT + "~=in]{margin:0!important;padding:0!important}" +
    "body[" + FIT + "~=in]{padding:" + BLEED + "px!important}" +
    "[" + FIT + "~=side]{margin-inline:0!important;padding-inline:0!important}" +
    "[" + FIT + "~=top]{margin-top:0!important}" +
    "[" + FIT + "~=end]{margin-bottom:0!important}" +
    "[" + FIT + "~=clear]{background-color:transparent!important}" +
    "body[" + FIT + "~=paper]{box-sizing:content-box!important;max-width:var(--ql-fit-width)!important;margin:" + BLEED + "px!important;padding:28px 32px!important;border-radius:10px!important;box-shadow:0 0 0 1px var(--ql-fit-line)!important}";
  document.head.append(sheet);
  const rgba = (color) => {
    paint.clearRect(0, 0, 1, 1); paint.fillStyle = "#0000"; paint.fillStyle = color; paint.fillRect(0, 0, 1, 1);
    return Array.from(paint.getImageData(0, 0, 1, 1).data);
  };
  const light = (rgb) => {
    const [r, g, b] = rgb.map((n) => { const c = n / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => { const x = light(a), y = light(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const HOLDS = /^(BODY|MAIN|DIV|ARTICLE|SECTION|HEADER|FOOTER)$/;
  const shown = (el) => Array.from(el.children).filter((child) => !/^(SCRIPT|STYLE|LINK|META|TEMPLATE)$/.test(child.tagName) && !child.hasAttribute("data-ql-bridge-ui") && child.getBoundingClientRect().height > 0);
  let ground = [255, 255, 255, 255], inner = document.body, card = false, said = "";
  // Read as a sheet of the App: no picture or frame, and a colour the App's ground can stand in for.
  const plain = (el) => {
    const css = getComputedStyle(el);
    if (css.backgroundImage !== "none" || css.boxShadow !== "none") return false;
    if (["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(css["border" + side + "Width"]) > 0)) return false;
    const own = rgba(css.backgroundColor);
    return own[3] === 0 || contrast(own, ground) <= 1.6;
  };
  // The boxes around the content, outermost first: each the only one shown in the one before it.
  const around = () => {
    const chain = [];
    for (let el = document.body; el && chain.length < 8 && HOLDS.test(el.tagName) && plain(el); ) {
      chain.push(el);
      const inside = shown(el);
      el = inside.length === 1 ? inside[0] : null;
    }
    return chain;
  };
  const answer = () => {
    const box = inner.getBoundingClientRect(), css = getComputedStyle(inner);
    let left = box.left, right = box.right;
    if (!card) {
      left += parseFloat(css.paddingLeft) || 0; right -= parseFloat(css.paddingRight) || 0;
      const parts = shown(inner).map((child) => child.getBoundingClientRect());
      if (parts.length) right = Math.min(right, Math.max(...parts.map((part) => part.right)));
    }
    const column = { left: Math.round(left + scrollX), width: Math.round(right - left) };
    const text = JSON.stringify(column);
    if (column.width <= 0 || text === said) return;
    said = text;
    parent.postMessage(Object.assign({ type: "ql:artifact", kind: "column" }, column), "*");
  };
  const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(answer) : null;
  const fit = () => {
    const body = document.body;
    if (!body) return;
    for (const el of document.querySelectorAll("[" + FIT + "]")) el.removeAttribute(FIT);
    const ink = rgba(getComputedStyle(body).color);
    card = !plain(root) || !plain(body) || contrast(ink, ground) < 4.5;
    const chain = card ? [body] : around();
    const mark = (el, words) => el.setAttribute(FIT, ((el.getAttribute(FIT) || "") + " " + words).trim());
    if (card) {
      // As wide as what it holds is drawn, so a narrow page is a narrow card.
      const widths = [];
      const own = getComputedStyle(body).backgroundColor;
      const bare = (el) => { const css = getComputedStyle(el); return css.backgroundImage === "none" && css.boxShadow === "none" && !(parseFloat(css.borderTopWidth) > 0) && (rgba(css.backgroundColor)[3] === 0 || css.backgroundColor === own); };
      for (let el = body, depth = 0; el && depth < 8 && HOLDS.test(el.tagName) && (el === body || bare(el)); depth++) {
        const width = parseFloat(getComputedStyle(el).maxWidth);
        if (width > 0) widths.push(width);
        if (el !== body) mark(el, "in");
        const inside = shown(el);
        el = inside.length === 1 ? inside[0] : null;
      }
      root.style.setProperty("--ql-fit-width", widths.length ? Math.min(...widths) + "px" : "none");
      if (rgba(own)[3] === 0) {
        const page = rgba(getComputedStyle(root).backgroundColor);
        const sheetOf = page[3] > 0 ? page : light(ink) < 0.4 ? [255, 255, 255] : [20, 20, 20];
        root.style.setProperty("--ql-fit-paper", "rgb(" + sheetOf.slice(0, 3).join(" ") + ")");
        mark(body, "paper own");
      } else mark(body, "paper");
    } else {
      for (const el of chain) mark(el, "in clear");
      // Several boxes side by side in the page, each centring itself: they begin at the same edge.
      const last = chain[chain.length - 1];
      if (last === body) for (const el of shown(body)) if (HOLDS.test(el.tagName) && plain(el)) mark(el, "side clear");
    }
    mark(root, "");
    inner = chain[chain.length - 1];
    // The first and the last part bring a distance to what stood around them; the App has its own.
    for (const [words, at] of [["top", 0], ["end", -1]])
      for (let el = shown(inner).at(at), depth = 0; el && depth < 4; el = shown(el).at(at), depth++) {
        mark(el, words);
        if (!HOLDS.test(el.tagName)) break;
      }
    if (sizes) { sizes.disconnect(); sizes.observe(inner); }
    answer();
  };
  // A frame of its own process runs this before its page has any layout: nothing has a height yet, so
  // nothing can be judged. The page is fitted again the moment it is laid out, not only once it loaded.
  let early = null;
  const fitOnceLaidOut = () => {
    if (early || typeof ResizeObserver !== "function") return;
    early = new ResizeObserver(() => {
      if (!shown(document.body).length) return;
      early.disconnect();
      early = null;
      fit();
    });
    for (const el of [document.body, ...document.body.children]) early.observe(el);
  };
  const dress = (look) => {
    ground = rgba(look["--page-ground"]);
    root.style.setProperty("--ql-fit-ground", look["--page-ground"]);
    root.style.setProperty("--ql-fit-line", look["--page-line"]);
    for (const [name, value] of Object.entries(look)) if (/^--page-[a-z-]+$/.test(name) && value) root.style.setProperty(name, value);
    fit();
    if (document.body && !shown(document.body).length) fitOnceLaidOut();
  };
  sheet.textContent += "body[" + FIT + "~=own]{background-color:var(--ql-fit-paper)!important}";
  let worn = first;
  dress(first);
  addEventListener("load", () => dress(worn));
  // The bridge switches the page's own light and dark on the same message, so this waits for it.
  addEventListener("message", (event) => {
    const data = event.source === parent ? event.data : null;
    if (!data || data.type !== "ql:artifact" || data.kind !== "mode" || !data.look || JSON.stringify(data.look) === JSON.stringify(worn)) return;
    worn = data.look;
    setTimeout(() => dress(worn), 0);
  });
}`

/** The page as the App's frame shows it. */
export const inAppLook = (html: string, look: PageLook): string =>
  `${html}<script>(${SCRIPT})(${JSON.stringify(look).replaceAll("<", "\\u003c")});</script>`
