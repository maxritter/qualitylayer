// The one script a shared page gets when comments travel with it. The list works without it; the script
// adds the numbers at their places. It is the same text in every page: what it needs to know of a
// comment stands in the list as data, so a page's policy can allow this script by its hash and no other.

/** Finds what a comment is about: its element by name, the words quoted, its own words, its section. */
const FIND = `
const flat = (text) => (text || "").replace(/\\s+/g, " ").trim();
const words = (text) => flat(text).slice(0, 120).toLowerCase();
const all = (scope, selector) => { try { return selector ? [...scope.querySelectorAll(selector)] : []; } catch (_) { return []; } };
const BLOCKS = "p,li,td,th,dt,dd,h1,h2,h3,h4,h5,h6,blockquote,figcaption,summary,label,button,a";
const passage = (el, quote) => {
  const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const from = node.data.indexOf(quote);
    if (from < 0) continue;
    const range = document.createRange();
    range.setStart(node, from);
    range.setEnd(node, from + quote.length);
    return { el, box: () => range.getBoundingClientRect() };
  }
  return whole(el);
};
const whole = (el) => ({ el, box: () => el.getBoundingClientRect() });
const quoted = (scope, quote) => {
  const holds = all(scope, BLOCKS).filter((el) => flat(el.textContent).toLowerCase().includes(words(quote)));
  const el = holds.sort((a, b) => a.textContent.length - b.textContent.length)[0];
  return el && passage(el, quote);
};
const find = (place) => {
  const scope = place.on ? document.querySelector(place.on) : document.body;
  if (!scope) return null;
  const named = (place.id && all(scope, "#" + CSS.escape(place.id))[0]) || (place.testId && all(scope, "[data-testid=" + CSS.escape(place.testId) + "]")[0]);
  if (place.quote) { const said = (named && quoted(named, place.quote)) || quoted(scope, place.quote); if (said) return said; }
  if (named) return whole(named);
  const same = (selector) => all(scope, selector).find((el) => words(el.textContent) === words(place.text));
  const el = place.text ? same(place.selector) || same(place.tag) || same(BLOCKS) : null;
  if (el) return whole(el);
  const only = !place.text && /[.#[]/.test(place.selector || "") ? all(scope, place.selector) : [];
  if (only.length === 1) return whole(only[0]);
  const section = place.section && (all(scope, "[data-screen-label]").find((el) => el.dataset.screenLabel === place.section) || all(scope, "h1,h2,h3").find((el) => words(el.textContent) === words(place.section)));
  return section ? whole(section) : null;
};
`

/** Where a number stands in the window; null while its place is hidden or scrolled out of its box. */
const SHOW = `
const spotOf = ({ el, box }) => {
  if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) return null;
  const { width, height, right, top } = box();
  if (!width || !height || top < -12 || top > innerHeight || right < 0) return null;
  for (let at = el.parentElement; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
    if (getComputedStyle(at).overflow === "visible") continue;
    const around = at.getBoundingClientRect();
    if (top < around.top - 12 || top > around.bottom || right < around.left) return null;
  }
  return { x: Math.max(2, Math.min(right - 2, innerWidth - 30)), y: Math.max(2, top - 12) };
};
const place = () => {
  const taken = [];
  notes.forEach((note) => {
    if (!note.pin) return;
    const spot = spotOf(note.found);
    note.pin.hidden = !spot;
    if (!spot) return;
    while (taken.some((other) => Math.abs(other.x - spot.x) < 22 && Math.abs(other.y - spot.y) < 22)) spot.x -= 24;
    taken.push(spot);
    note.pin.style.translate = spot.x + "px " + spot.y + "px";
    note.spot = spot;
  });
  if (open) lay();
};
const lay = () => {
  say.hidden = open.pin.hidden;
  if (say.hidden) return;
  const { x, y } = open.spot, below = y + 30;
  say.style.translate = Math.max(8, Math.min(x - 230, innerWidth - 268)) + "px " + (below + say.offsetHeight <= innerHeight ? below : Math.max(8, y - say.offsetHeight - 6)) + "px";
};
const close = () => {
  if (open) open.pin.setAttribute("aria-expanded", "false");
  open = null;
  say.hidden = true;
};
const show = (note) => {
  close();
  open = note;
  say.replaceChildren(...[...note.text.childNodes].map((node) => node.cloneNode(true)));
  note.pin.setAttribute("aria-expanded", "true");
  lay();
};
const go = (note) => {
  if (!note.pin) return;
  for (let at = note.found.el.closest("details"); at; at = at.parentElement && at.parentElement.closest("details")) at.open = true;
  note.found.el.scrollIntoView({ block: "center" });
  place();
  if (note.pin.hidden) return;
  list.open = false;
  show(note);
  note.pin.focus({ preventScroll: true });
};
`

/** Looks for places again when the page changes, and keeps clear of a button the page has in our corner. */
const START = `
const pinFor = (note) => {
  const pin = document.createElement("button");
  pin.type = "button";
  pin.className = "pin";
  pin.textContent = note.number;
  pin.setAttribute("aria-label", "Comment " + note.number);
  pin.setAttribute("aria-expanded", "false");
  pin.setAttribute("aria-describedby", "say");
  pin.addEventListener("click", () => (open === note ? close() : show(note)));
  root.append(pin);
  return pin;
};
const look = () => {
  notes.forEach((note) => {
    if (note.found && note.found.el.isConnected) return;
    note.found = find(note.place);
    if (note.found && !note.pin) note.pin = pinFor(note);
    if (!note.found && note.pin) { if (open === note) close(); note.pin.remove(); note.pin = null; }
    note.item.toggleAttribute("data-found", Boolean(note.found));
    note.item.firstElementChild.disabled = !note.found;
  });
  clear();
  place();
};
const fixed = (el) => { for (let at = el; at; at = at.parentElement) if (/fixed|sticky/.test(getComputedStyle(at).position)) return true; return false; };
const theirs = (x, y) => document.elementsFromPoint(x, y).some((el) => el !== host && el.closest("button,a,label,input,[role=button]") && fixed(el));
const clear = () => {
  const width = list.firstElementChild.offsetWidth;
  let up = 14;
  for (let tries = 0; tries < 4; tries++, up += 52) {
    const y = innerHeight - up - 19;
    if (![20, width / 2, width].some((x) => theirs(innerWidth - 14 - x, y))) break;
  }
  host.style.setProperty("--up", up + "px");
};
let soon = 0, frame = 0;
const later = () => { clearTimeout(soon); soon = setTimeout(look, 150); };
const next = () => { frame = frame || requestAnimationFrame(() => { frame = 0; place(); }); };
root.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const back = open ? open.pin : list.open ? list.firstElementChild : null;
  close();
  list.open = false;
  if (back) back.focus({ preventScroll: true });
});
list.addEventListener("toggle", () => { if (list.open) close(); });
document.addEventListener("pointerdown", (event) => { if (event.target !== host) close(); });
document.addEventListener("scroll", next, { capture: true, passive: true });
addEventListener("resize", later);
addEventListener("load", look);
new ResizeObserver(next).observe(document.body);
new MutationObserver(() => { next(); later(); }).observe(document.body, { childList: true, subtree: true, attributes: true });
look();
`

export const COMMENT_LAYER_SCRIPT = `(() => {
"use strict";
const host = document.currentScript.previousElementSibling, inside = host.querySelector("template");
const root = host.shadowRoot || host.attachShadow({ mode: "open" });
if (inside) root.append(inside.content);
document.documentElement.append(host);
const list = root.querySelector("details"), say = root.querySelector(".say");
let open = null;
const notes = [...root.querySelectorAll("li")].map((item) => {
  const button = document.createElement("button");
  button.type = "button";
  button.append(...item.childNodes);
  item.append(button);
  const note = { item, place: JSON.parse(item.dataset.place), number: button.firstElementChild.textContent, text: button.lastElementChild, found: null, pin: null };
  button.addEventListener("click", () => go(note));
  return note;
});
${FIND}${SHOW}${START}})()`
