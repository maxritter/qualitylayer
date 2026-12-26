// How QualityLayer tells a page its theme: `data-theme`, the class `dark` and `color-scheme` on the root.
// Every place that does it runs this one function, so the App, the pictures and the exported files agree.

/**
 * JavaScript source of `(theme) => void`, for a page's own document.
 *
 * A page may use the same names for its parts: `.dark { display: none }` for its dark pictures hid whole
 * documents. A rule that names no root (`html`, `:root`) and meets it only through what is set here gives
 * the root its tokens and colours; its box (display, size, position, opacity) stays with the page's parts.
 * The rule keeps its place and its weight, also in a stylesheet that arrives later.
 */
export const SET_PAGE_THEME = `((theme) => {
  const root = document.documentElement;
  const look = /^(?:--|color|background|accent-color|caret-color|scrollbar-color|fill|stroke|font-(?!size)|transition)/;
  const borrowed = (part) => /dark|data-theme/.test(part) && !/html|:root/i.test(part) && root.matches(part);
  const partsOnly = (rule) => {
    const parts = rule.selectorText.split(/,(?![^(]*\\))/);
    if (!parts.some(borrowed)) return;
    const box = [...rule.style].filter((name) => !look.test(name));
    if (!box.length) return;
    const list = rule.parentRule || rule.parentStyleSheet;
    const selector = parts.map((part) => borrowed(part) ? part + ":where(:not(:root))" : part).join(",");
    list.insertRule(selector + "{" + rule.style.cssText + "}", [...list.cssRules].indexOf(rule) + 1);
    for (const name of box) rule.style.removeProperty(name);
  };
  const walk = (rules) => {
    for (const rule of [...rules]) {
      if (rule.cssRules) walk(rule.cssRules);
      if (rule.selectorText) partsOnly(rule);
    }
  };
  const keepBox = () => {
    for (const sheet of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) { try { walk(sheet.cssRules); } catch (_) {} }
  };
  root.dataset.theme = theme;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  keepBox();
  if (window.qlKeepsBox) return;
  window.qlKeepsBox = true;
  let sheets = document.styleSheets.length;
  new MutationObserver(() => {
    if (document.styleSheets.length === sheets) return;
    sheets = document.styleSheets.length;
    keepBox();
  }).observe(document, { childList: true, subtree: true });
  addEventListener("load", keepBox);
})`
