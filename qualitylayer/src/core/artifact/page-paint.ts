// Whether a page shows anything a person can see, measured where it is drawn: `artifact check --render`,
// the exports and the App's own frames ask the same question.

export type PagePaint = {
  /** Something is on the page: words, a picture, a control or a drawn box. */
  shows: boolean
  /** The page has something to show: markup, words or a script of its own. */
  content: boolean
  /** Why nothing shows, where the page's root or body hides it. */
  cause?: string
}

/** JavaScript source of `() => PagePaint`, for a page's own document. */
export const PAGE_PAINT = `(() => {
  const root = document.documentElement, body = document.body;
  const silent = /^(?:script|style|noscript|template|meta|link|title|head|base)$/i;
  const control = /^(?:canvas|video|audio|iframe|object|embed|input|textarea|select|button|progress|meter)$/i;
  const ours = (el) => el.hasAttribute("data-ql-bridge-ui") || el.hasAttribute("data-ql-theme-toggle");
  const placed = (box) => box.width >= 2 && box.height >= 2 && box.right + scrollX > 0 && box.bottom + scrollY > 0;
  const colour = (css) => /^(?:transparent|rgba\\(0, 0, 0, 0\\))$/.test(css.backgroundColor) ? "" : css.backgroundColor;
  /** A gradient or a picture, a coloured area, a small box; a large one in the colour it stands on is only the page's ground. */
  const boxed = (css, box, ground) => css.backgroundImage !== "none" || !["", ground].includes(colour(css))
    || (box.width * box.height < innerWidth * innerHeight / 2 && (colour(css) !== "" || parseFloat(css.borderTopWidth) > 0));
  const pictured = (el) => /^img$/i.test(el.tagName) ? el.naturalWidth > 0 : /^svg$/i.test(el.tagName) && el.childElementCount > 0;
  const drawn = (el, css, box, ground) => placed(box) && el !== root && el !== body
    && (control.test(el.tagName) || pictured(el) || boxed(css, box, ground) || (el.tagName.includes("-") && !el.childNodes.length));
  const words = (text) => {
    if (!text.data.trim()) return false;
    const range = document.createRange();
    range.selectNodeContents(text);
    return placed(range.getBoundingClientRect());
  };
  const gone = (css) => css.display === "none" || Number(css.opacity) === 0;
  const open = (css) => css.overflow === "visible";
  /** A box without a size that clips. The root never does, nor a body whose overflow is the window's. */
  const closes = (el, css, box) => css.display !== "contents" && !open(css) && (!box.width || !box.height)
    && el !== root && !(el === body && open(getComputedStyle(root)));
  const lifts = (css) => [css.transform, css.filter, css.perspective].some((value) => value !== "none") || /paint|layout|strict|content/.test(css.contain);
  /** What a closed box around it hides, by position: in the flow, absolute and fixed. */
  const flow = { absolute: 1, fixed: 2 };
  const seen = (el, shut, ground) => {
    if (silent.test(el.tagName) || ours(el)) return false;
    const css = getComputedStyle(el), box = el.getBoundingClientRect(), visible = css.visibility === "visible";
    if (gone(css)) return false;
    const hidden = shut[flow[css.position] || 0];
    if (visible && !hidden && drawn(el, css, box, ground)) return true;
    const inside = hidden || closes(el, css, box);
    const within = [true, css.position !== "static" || lifts(css), lifts(css)].map((holds, at) => holds ? inside : shut[at]);
    return [...(el.shadowRoot ? el.shadowRoot.childNodes : []), ...el.childNodes]
      .some((node) => node.nodeType === 1 ? seen(node, within, colour(css) || ground) : node.nodeType === 3 && visible && !inside && words(node));
  };
  const hides = { display: "none", visibility: "hidden", opacity: "0" };
  const ruleOf = (el, name, rules) => {
    for (const rule of [...rules].reverse()) {
      const inner = rule.cssRules && ruleOf(el, name, rule.cssRules);
      if (inner) return inner;
      if (rule.selectorText && el.matches(rule.selectorText) && rule.style.getPropertyValue(name) === hides[name]) return rule.selectorText;
    }
    return "";
  };
  const causeOf = (el) => {
    const name = Object.keys(hides).find((each) => getComputedStyle(el)[each] === hides[each]);
    if (!name) return "";
    const rule = [...document.styleSheets].reverse().map((sheet) => { try { return ruleOf(el, name, sheet.cssRules); } catch (_) { return ""; } }).find(Boolean);
    return "<" + el.tagName.toLowerCase() + "> has " + name + ": " + hides[name] + (rule ? ', from the rule "' + rule.slice(0, 120) + '"' : "");
  };
  if (!body) return { shows: false, content: false };
  if (seen(root, [false, false, false], "rgb(255, 255, 255)")) return { shows: true, content: true };
  const authored = (script) => !script.hasAttribute("data-ql") && !script.textContent.includes('"ql:artifact"');
  const content = [...body.childNodes].some((node) => node.nodeType === 3 && node.data.trim()) || [...body.querySelectorAll("*")].some((el) => !silent.test(el.tagName) && !ours(el))
    || [...document.scripts].some(authored);
  const cause = causeOf(root) || causeOf(body);
  return Object.assign({ shows: false, content }, cause ? { cause } : {});
})`
