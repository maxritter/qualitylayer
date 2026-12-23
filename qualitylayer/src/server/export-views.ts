// A page on paper or as text cannot be switched. Where a page has a switch (`data-ql-view` on each
// alternative), PDF and Markdown show every one of them under its caption, one after the other.

import { beforeBodyEnd } from "../core/export/theme-toggle.ts"

export const declaresViews = (html: string): boolean => /\sdata-ql-view\s*=/i.test(html)

/** Runs last, after the page's own scripts chose what to hide. The words of the caption are the page's. */
const SHOW_ALL = `addEventListener("load", () => {
  const nameOf = (view) => view.getAttribute("data-ql-view").replace(/\\s+/g, " ").trim();
  const views = Array.from(document.querySelectorAll("[data-ql-view]")).filter(nameOf);
  const names = new Set(views.map(nameOf));
  for (const view of views) {
    const force = (name, value) => view.style.setProperty(name, value, "important");
    view.removeAttribute("hidden");
    view.removeAttribute("aria-hidden");
    const css = getComputedStyle(view);
    if (css.display === "none") force("display", "block");
    if (css.visibility !== "visible") force("visibility", "visible");
    if (Number(css.opacity) < 1) force("opacity", "1");
    // Alternatives laid over each other stand one below the other.
    if (css.position === "absolute" || css.position === "fixed") {
      force("position", "relative");
      force("inset", "auto");
      const stage = view.parentElement;
      if (stage) for (const [name, value] of [["height", "auto"], ["max-height", "none"], ["aspect-ratio", "auto"], ["display", "block"]]) stage.style.setProperty(name, value, "important");
    }
    const caption = document.createElement("p");
    caption.textContent = nameOf(view);
    caption.setAttribute("aria-hidden", "true");
    caption.style.cssText = "margin:16px 0 8px;font-weight:600;break-after:avoid";
    view.before(caption);
  }
  // The switch itself has nothing left to do.
  for (const button of document.querySelectorAll("button,[role=tab]")) {
    const group = button.parentElement;
    const choices = group ? Array.from(group.children) : [];
    if (choices.length > 1 && choices.every((each) => names.has(each.textContent.replace(/\\s+/g, " ").trim()))) group.style.setProperty("display", "none", "important");
  }
});`

/** The page with every alternative of its switches shown; a page without one comes back as it is. */
export const withAllViews = (html: string): string =>
  declaresViews(html) ? beforeBodyEnd(html, `<script>${SHOW_ALL}</script>`) : html
