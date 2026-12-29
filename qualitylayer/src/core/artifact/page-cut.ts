// What a page's own boxes cut off, measured where it is drawn: words that run past the box that hides
// them, and a drawn diagram wider than its frame. A switch (`data-ql-view`) is looked at side by side:
// each hidden side is shown alone in its place, measured, and put back.

export type PageCut = {
  /**
   * `words` and `diagram` are cut; an `empty` side shows nothing, a `picture` on it cannot be drawn;
   * `unseen` is a part the page opens hidden and does not mark as a side, so nobody looked at it.
   */
  kind: "words" | "diagram" | "empty" | "picture" | "unseen"
  /** What a person reads there, shortened. */
  text: string
  /** The caption of the side it is on, when that side is hidden as the page opens. */
  view?: string
  side?: "left" | "right" | "top" | "bottom"
  /** How far it runs past the box, in CSS pixels. */
  by?: number
  /** The box that hides it. */
  box?: string
}

/** JavaScript source of `() => Promise<PageCut[]>`, for a page's own document. */
export const PAGE_CUTS = `(async () => {
  const root = document.documentElement;
  const tidy = (text) => text.replace(/\\s+/g, " ").trim();
  const short = (text) => { const words = tidy(text); return words.length > 60 ? words.slice(0, 59).trimEnd() + "…" : words; };
  const nameOf = (view) => tidy(view.getAttribute("data-ql-view"));
  const boxName = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : el.classList.length ? "." + [...el.classList].slice(0, 2).join(".") : "");
  const hides = (value) => value === "hidden" || value === "clip";
  const scrolls = (value) => value === "auto" || value === "scroll";
  const lifts = (css) => [css.transform, css.filter, css.perspective].some((value) => value !== "none") || /paint|layout|strict|content/.test(css.contain);
  const moves = (el) => el.getAnimations().some((each) => each.effect?.getTiming().iterations === Infinity);
  /** Shortened on purpose: an ellipsis, a line clamp or a fade says that there is more. */
  const meant = (css) => ({ x: css.textOverflow !== "clip", y: !/^(?:none|)$/.test(css.webkitLineClamp || ""), both: css.maskImage !== "none" });
  /** The box inside the borders, as drawn. */
  const inside = (el, css) => {
    const box = el.getBoundingClientRect(), scale = el.offsetWidth ? box.width / el.offsetWidth : 1;
    const edge = (side) => parseFloat(css["border" + side + "Width"]) * scale || 0;
    return { left: box.left + edge("Left"), right: box.right - edge("Right"), top: box.top + edge("Top"), bottom: box.bottom - edge("Bottom") };
  };
  const inFlow = (el, css) => el instanceof SVGElement ? /^(?:svg|foreignObject)$/.test(el.tagName) : !/^(?:inline|contents)$/.test(css.display);
  /** How far \`rect\`, drawn in \`start\`, runs past a box that hides it. Null when none cuts it, it can be scrolled to, or nothing of it shows.
   * \`frame\` cuts even where it scrolls. */
  const cutOf = (rect, start, slack, frame) => {
    const seen = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    let worst = null, holder = 0;
    const meet = (el, box, x, y, stated) => {
      const over = [["left", box.left - seen.left, x, stated.x], ["right", seen.right - box.right, x, stated.x], ["top", box.top - seen.top, y, stated.y], ["bottom", seen.bottom - box.bottom, y, stated.y]];
      for (const [side, by, overflow, intended] of over) {
        if (overflow === "visible" || by <= 0) continue;
        if (hides(overflow) && !intended && !stated.both && by > slack[side] && by > (worst?.by ?? 0)) worst = { side, by: Math.round(by), box: boxName(el) };
        seen[side] = box[side];
      }
      return seen.right - seen.left > 2 && seen.bottom - seen.top > 2;
    };
    for (let el = start; el && el !== document.body && el !== root; el = el.parentElement) {
      const css = getComputedStyle(el), lifted = lifts(css);
      if (moves(el)) return null;
      // An absolute or fixed box is held, and cut, only by the box it is placed in.
      if (holder === 2 ? !lifted : holder === 1 && css.position === "static" && !lifted) continue;
      if (inFlow(el, css) && (hides(css.overflowX) || scrolls(css.overflowX) || hides(css.overflowY) || scrolls(css.overflowY))) {
        const box = inside(el, css);
        // Words for a screen reader stand in a box of a pixel.
        if (box.right - box.left <= 4 || box.bottom - box.top <= 4) return null;
        if (!meet(el, box, el === frame && scrolls(css.overflowX) ? "hidden" : css.overflowX, css.overflowY, meant(css))) return null;
      }
      holder = { absolute: 1, fixed: 2 }[css.position] || 0;
    }
    // The window cuts the page only sideways: it is as tall as the page here.
    const page = [root, document.body].find((el) => hides(getComputedStyle(el).overflowX));
    if (page && !meet(page, { left: -scrollX, right: root.clientWidth - scrollX }, "hidden", "visible", {})) return null;
    return worst;
  };
  const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.closest('[aria-hidden="true"],[data-ql-bridge-ui],[data-ql-theme-toggle]');
  const union = (rects) => rects.reduce((all, one) => ({ left: Math.min(all.left, one.left), right: Math.max(all.right, one.right), top: Math.min(all.top, one.top), bottom: Math.max(all.bottom, one.bottom) }));
  const DRAWING = "[data-ql-diagram] > svg, svg[aria-roledescription]";
  /** The frame QualityLayer puts around a diagram scrolls without saying so, and a person sees half a drawing. A box the page's author lets scroll is meant. Mermaid leaves 8 px of air around its parts. */
  const diagramCuts = (scope, cut) => [...scope.querySelectorAll(DRAWING)].filter((svg) => svg.parentElement && svg.checkVisibility()).flatMap((svg) => {
    const found = cutOf(svg.getBoundingClientRect(), svg.parentElement, { left: 8, right: 8, top: 8, bottom: 8 }, svg.closest("[data-ql-diagram]"));
    if (!found) return [];
    cut.add(svg);
    return [{ kind: "diagram", text: short([...svg.querySelectorAll("text, .nodeLabel")].map((label) => tidy([...label.childNodes].map((row) => row.textContent).join(" "))).filter(Boolean).slice(0, 3).join(", ")), ...found }];
  });
  /** The lines of each block of words: a line that a link or a bold word breaks up is one. */
  const blocksIn = (scope) => {
    const blocks = new Map(), walk = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const parent = node.parentElement;
      if (!node.data.trim() || !parent || /^(?:script|style|noscript|title|desc|option)$/i.test(parent.tagName) || !shown(parent)) continue;
      const range = document.createRange();
      range.setStart(node, node.data.search(/\\S/));
      range.setEnd(node, node.data.trimEnd().length);
      const lines = [...range.getClientRects()].filter((line) => line.width > 0 && line.height > 0);
      if (!lines.length) continue;
      let block = parent;
      while (block.parentElement && (block instanceof SVGElement ? /^(?:tspan|textPath|a)$/.test(block.tagName) : /^(?:inline|contents)$/.test(getComputedStyle(block).display))) block = block.parentElement;
      const known = blocks.get(block) ?? { lines: [], text: "" };
      known.lines.push(...lines);
      known.text += node.data;
      blocks.set(block, known);
    }
    return blocks;
  };
  /** A closed select is as wide as the page says; what it needs is measured on a copy with the chosen words alone. */
  const choiceCuts = (scope) => [...scope.querySelectorAll("select")].flatMap((select) => {
    const chosen = select.selectedOptions[0], css = getComputedStyle(select);
    if (!chosen || select.multiple || select.size > 1 || css.textOverflow !== "clip" || !shown(select)) return [];
    const copy = select.cloneNode(false);
    copy.append(chosen.cloneNode(true));
    copy.removeAttribute("id");
    copy.style.cssText = "position:absolute!important;visibility:hidden!important;width:max-content!important;min-width:0!important;max-width:none!important";
    select.after(copy);
    const by = copy.offsetWidth - select.offsetWidth;
    copy.remove();
    return by > 1 ? [{ kind: "words", text: short(chosen.text), side: "right", by, box: boxName(select) }] : [];
  });
  const cutsIn = (scope) => {
    const cut = new Set(), found = [...diagramCuts(scope, cut), ...choiceCuts(scope)];
    for (const [block, { lines, text }] of blocksIn(scope)) {
      if ([...cut].some((svg) => svg.contains(block))) continue;
      // The box of a line is taller than its letters: a tight line height cuts none of them.
      const tall = Math.max(3, Math.min(...lines.map((line) => line.height)) * 0.3);
      const over = cutOf(union(lines), block, { left: 3, right: 3, top: tall, bottom: tall });
      if (over) found.push({ kind: "words", text: short(text), ...over });
    }
    return found;
  };
  const found = cutsIn(document.body);
  const visible = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  /** The outermost hidden box of each part that has words; what QualityLayer or a control adds is none of the page's. */
  const unseen = [...document.body.querySelectorAll("*")].filter((el) => el instanceof HTMLElement && !visible(el) && (el.parentElement === document.body || visible(el.parentElement)) && !/^(?:script|style|template|noscript|option|optgroup|datalist|br|dialog)$/i.test(el.tagName) && !el.matches('[popover],[role="dialog"],[role="tooltip"]') && !el.closest("[data-ql-view],[data-ql-bridge-ui],[data-ql-theme-toggle],[data-ql-diagram]") && !el.querySelector("[data-ql-view]") && tidy(el.textContent).length > 1);
  for (const el of unseen) {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), words = [];
    while (walk.nextNode()) words.push(walk.currentNode.data);
    found.push({ kind: "unseen", text: short(words.join(" ")), box: boxName(el) });
  }
  const views = [...document.querySelectorAll("[data-ql-view]")].filter(nameOf);
  const apart = (a, b) => a !== b && !a.contains(b) && !b.contains(a);
  /** The sides of the switch a side belongs to: those in the nearest box that holds another one. */
  const sidesOf = (view) => {
    for (let box = view.parentElement; box; box = box.parentElement) {
      const others = views.filter((each) => apart(view, each) && box.contains(each));
      if (others.length) return others;
    }
    return [];
  };
  const force = (el, name, value) => el.style.setProperty(name, value, "important");
  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  for (const view of views) {
    if (view.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || !view.parentElement?.checkVisibility()) continue;
    const sides = sidesOf(view), name = nameOf(view), kept = ["hidden", "aria-hidden", "style"];
    const before = [view, ...sides].map((el) => [el, kept.map((attr) => el.getAttribute(attr))]);
    for (const side of sides) if (nameOf(side) !== name) force(side, "display", "none");
    view.removeAttribute("hidden");
    view.removeAttribute("aria-hidden");
    if (getComputedStyle(view).display === "none") force(view, "display", "block");
    force(view, "visibility", "visible");
    force(view, "opacity", "1");
    await frames();
    for (const image of view.querySelectorAll("img[src]")) {
      image.loading = "eager";
      if (image.checkVisibility() && !(await image.decode().then(() => true, () => false))) found.push({ kind: "picture", text: short(image.alt || boxName(image)), view: name });
    }
    const box = view.getBoundingClientRect();
    if (getComputedStyle(view).display !== "contents" && (box.width < 2 || box.height < 2)) found.push({ kind: "empty", text: name, view: name });
    for (const each of cutsIn(view)) found.push({ ...each, view: name });
    for (const [el, was] of before) kept.forEach((attr, at) => was[at] === null ? el.removeAttribute(attr) : el.setAttribute(attr, was[at]));
  }
  return found;
})`
