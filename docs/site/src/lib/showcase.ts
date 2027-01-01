/**
 * The hero showcase's timeline: the App walking through the payments example on real captures, with a
 * camera, a cursor and highlights. It opens on a software factory as code: two lines are typed into its
 * factory.yaml, the drawing grows with them, and the first task starts on it. You read the Plan and approve
 * it, look into the build and the code, see the typed review among the checks, approve the result and create
 * the pull request. Every frame is a pure function of time, so a station can seek to its step and a capture
 * can render any frame. Points and rectangles are percentages of the App window (the capture without its
 * 50 px frame); a camera is a centre and a zoom.
 *
 * Positions come from tour-geometry.json, which the screenshot script measures on the page each capture
 * shows (tools/website-screenshots.mjs), so a refreshed capture moves the cursor and the highlights with it.
 * On the factory the camera holds the code and the drawing together. From the task on it has one close
 * framing: the work area without the App's sidebar, the step page and the conversation side by side.
 */
import GEOMETRY from "./tour-geometry.json";

export type Shot = "factory" | "factory-lines" | "factory-typed" | "factory-saved" | "factory-task"
  | "plan" | "plan-screen" | "implement" | "implement-code"
  | "verify-checking" | "verify" | "verify-screen" | "approved" | "pull-request";
export type Point = { x: number; y: number };
export type Rect = Point & { w: number; h: number };
export type Camera = Point & { s: number };
/** What the caption under the stage says: the factory, a workflow step, or the pull request after it. */
export type Caption = "factory" | "plan" | "implement" | "verify" | "pull-request";
type Beat =
  | [number, "cam", Camera | null, number]
  | [number, "cur", Point, number]
  | [number, "click"]
  | [number, "mark", Rect | null]
  | [number, "shot", Shot]
  /** The next picture's lines, uncovered from left to right as they are typed, in this many ms. */
  | [number, "type", Shot, Rect[], number]
  | [number, "say", Caption];
export type Chapter = { id: string; dur: number; beats: Beat[] };

type Box = [number, number, number, number];
type Measured = { targets: Record<string, Box> };
const G = GEOMETRY as unknown as { window: { width: number; height: number }; shots: Record<Shot, Measured> };

/** A measured box as a rectangle of the window, with a little air around it. */
function rect(shot: Shot, target: string, pad = 4): Rect {
  const box = G.shots[shot]?.targets[target];
  if (!box) throw new Error(`tour-geometry.json has no ${target} on ${shot}`);
  const [x, y, w, h] = box;
  return windowRect([x, y, w, h], pad);
}
function windowRect([x, y, w, h]: number[], pad = 0): Rect {
  const { width, height } = G.window;
  return { x: ((x - pad) / width) * 100, y: ((y - pad) / height) * 100, w: ((w + 2 * pad) / width) * 100, h: ((h + 2 * pad) / height) * 100 };
}
const centre = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
/** Where the cursor rests to point at a highlight: its right end, where rows keep their chevrons and counts. */
const tip = (r: Rect): Point => ({ x: r.x + r.w - Math.min(2.5, r.w / 4), y: r.y + Math.min(r.h / 2, 3.5) });
/** Beside a highlight, so the cursor covers none of its words. */
const beside = (r: Rect): Point => ({ x: r.x + r.w + 0.8, y: r.y + r.h * 0.6 });
/** The App's sidebar is 232 px wide; the work area starts where it ends. */
const SIDEBAR = (232 / G.window.width) * 100;
/**
 * The work area beside the sidebar: the zoom just drops the sidebar. It stays at the top, where the
 * header's buttons are, and moves down only as far as the lowest of `rects` needs.
 */
function work(...rects: Rect[]): Camera {
  const s = 100 / (100 - SIDEBAR), seen = 100 / s;
  const bottom = Math.max(0, ...rects.map((r) => r.y + r.h)) + 1.5;
  return { x: 100, y: bottom <= seen ? seen / 2 : Math.min(100 - seen / 2, bottom - seen / 2), s };
}
const TOP = work();
/** The part of a tall pane that shows from the top, so its highlight closes inside the picture. */
const shown = (r: Rect): Rect => ({ ...r, h: Math.min(r.h, 100 / TOP.s - 1 - r.y) });
/** The closest framing that holds `r`. */
const close = (r: Rect): Camera => ({ ...centre(r), s: Math.min(100 / r.w, 100 / r.h) });
const same = (a: Camera, b: Camera) => Math.abs(a.y - b.y) < 0.01;
/** One highlight around two parts that belong together. */
const around = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/**
 * The walkthrough opens on the whole App and moves onto the code and its drawing. From the New task card on it
 * stays in the work area: Code is a tab beside the steps, so it opens under the same two rows. The approval in
 * the header leads from step to step. After the pull request it shows the whole App again.
 */
function build(): Chapter[] {
  const r = rect;
  const pane = r("factory", "pane", 0), start = r("factory", "start", 0), card = r("factory", "verify", 0);
  const choice = r("factory", "choice", 1), ways = around(r("factory", "other"), r("factory", "way"));
  const typed = [r("factory-typed", "checks", 0), r("factory-typed", "reviews", 0)], save = r("factory-typed", "save", 3);
  const lines = around(r("factory-typed", "checks", 1), r("factory-typed", "reviews", 1)), grown = r("factory-saved", "grown", 6), newTask = r("factory-saved", "new-task", 3);
  const onFactory = r("factory-task", "factory"), startPlan = r("factory-task", "start", 3);
  const diagram = r("plan", "diagram"), views = r("plan-screen", "views"), approvePlan = r("plan-screen", "approve", 3);
  const item = r("implement", "item", 1), code = r("implement", "code", 3), diff = shown(r("implement-code", "diff", -4));
  const security = r("verify-checking", "security", 2), numbers = r("verify", "numbers"), picture = r("verify-screen", "shot"), approve = r("verify-screen", "approve", 3);
  const create = r("approved", "create", 3), list = r("pull-request", "list", 3);
  // The cursor moves to point at what lights up, so it never rests on the button it clicked.
  const show = (at: number, target: Rect, point = tip(target)): Beat[] => [[at - 250, "cur", point, 650], [at, "mark", target]];
  // Down to what sits low; nothing when it shows from the top.
  const down = (at: number, cam: Camera): Beat[] => (same(cam, TOP) ? [] : [[at, "cam", cam, 650]]);
  // To a button in the header: the highlight goes first, then the camera comes back up from `cam`.
  const press = (at: number, target: Rect, cam: Camera = TOP): Beat[] => [
    [at, "mark", null], ...(same(cam, TOP) ? [] : [[at + 50, "cam", TOP, 650] as Beat]),
    [at + 50, "cur", centre(target), 750], [at + 900, "click"]];
  // The stages and the code beside them, without the ways back on the left.
  const both = { x: start.x - 1.2, w: 101.2 - start.x };
  const opening = close({ ...both, y: pane.y - 1, h: choice.y + choice.h + 3 - pane.y });
  const ending = close({ ...both, y: card.y - 8, h: 100 - card.y });
  const screenCam = work(views), itemCam = work(item), securityCam = work(security), numbersCam = work(numbers), pictureCam = work(picture), listCam = work(list), savedCam = work(grown), taskCam = work({ ...startPlan, h: startPlan.h + 3 });
  return [
    { id: "factory", dur: 17200, beats: [
      [0, "shot", "factory"], [0, "say", "factory"],
      [350, "cam", opening, 1000],
      // The choice in the code, then the same choice in the drawing.
      ...show(1700, choice, beside(choice)), ...show(3300, ways, beside(ways)),
      // Verify is picked in the drawing; its code ends with the two lines that are typed now.
      [4600, "mark", null], [4650, "cam", ending, 800], [4700, "cur", centre(card), 800], [5600, "click"], [5750, "shot", "factory-lines"],
      [6000, "cur", beside(lines), 600],
      [6400, "type", "factory-typed", typed, 2300],
      [8800, "mark", lines],
      // Saved, the same stage of the drawing says what it checks now.
      [9900, "mark", null], [9950, "cam", savedCam, 700], [10000, "cur", centre(save), 800], [10900, "click"], [11050, "shot", "factory-saved"],
      ...show(11400, grown, beside(grown)),
      ...press(13100, newTask, savedCam), [14150, "shot", "factory-task"], ...down(14150, taskCam),
      ...show(14800, onFactory),
      [16100, "mark", null], [16100, "cur", centre(startPlan), 700], [16950, "click"]] },
    { id: "plan", dur: 7600, beats: [
      [0, "shot", "plan"], [0, "say", "plan"], [0, "cam", TOP, 500],
      // The page's diagram first, then further down the screen it draws.
      ...show(900, diagram),
      [3100, "mark", null], [3300, "shot", "plan-screen"], ...down(3300, screenCam),
      ...show(4000, views),
      ...press(5600, approvePlan, screenCam), [6650, "mark", approvePlan], [7300, "mark", null]] },
    { id: "implement", dur: 7000, beats: [
      [0, "shot", "implement"], [0, "say", "implement"],
      // The slices from the top, down at the task in work, then the code beside it while the agents build.
      ...down(600, itemCam), ...show(1300, item),
      ...press(3200, code, itemCam), [4200, "shot", "implement-code"],
      ...show(4800, diff),
      [6800, "mark", null]] },
    { id: "verify", dur: 15700, beats: [
      // The review typed into the factory runs here.
      [0, "shot", "verify-checking"], [0, "say", "verify"], ...down(0, securityCam),
      ...show(800, security, beside(security)),
      [3000, "mark", null], [3200, "shot", "verify"], ...down(3200, numbersCam), ...show(4000, numbers),
      [5600, "mark", null], [5800, "shot", "verify-screen"], ...down(5800, pictureCam), ...show(6500, picture),
      // Approve saves the decision; Create pull request is the separate action that publishes.
      ...press(8300, approve, pictureCam), [9300, "shot", "approved"],
      [9700, "mark", create], ...press(10500, create),
      [11500, "shot", "pull-request"], [11500, "say", "pull-request"],
      ...down(11700, listCam), ...show(12300, list),
      [14000, "mark", null], [14200, "cam", null, 1000], [15500, "shot", "factory"]] },
  ];
}

export const CHAPTERS: Chapter[] = build();
export const DURATION = CHAPTERS.reduce((sum, c) => sum + c.dur, 0);
export const STARTS = CHAPTERS.map((_, i) => CHAPTERS.slice(0, i).reduce((sum, c) => sum + c.dur, 0));

export type View = { s: number; tx: number; ty: number };
export type Frame = {
  /** The chapter playing, and how far into it. */
  step: number;
  progress: number;
  /** What the caption under the stage says. */
  caption: Caption;
  view: View;
  cursor: Point;
  press: boolean;
  ripple: (Point & { k: number }) | null;
  mark: Rect | null;
  markOn: number;
  /** The shot fading out, the shot fading in and how far the fade is. */
  from: Shot;
  to: Shot;
  fade: number;
  /** While lines are typed: the part of `to` that stands already, as the corners of a shape. */
  typed: Point[] | null;
};

const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** The translation that centres the camera, kept inside the window. */
export function view(cam: Camera | null): View {
  if (!cam) return { s: 1, tx: 0, ty: 0 };
  const s = cam.s;
  const clamp = (v: number) => Math.min(0, Math.max(100 - 100 * s, v));
  return { s, tx: clamp(50 - cam.x * s), ty: clamp(50 - cam.y * s) };
}

const lastOf = <T,>(c: Chapter, kind: Beat[1], fallback: T): T =>
  c.beats.reduce<T>((v, b) => (b[1] === kind && b[2] ? (b[2] as T) : v), fallback);
const previous = (i: number) => CHAPTERS[(i - 1 + CHAPTERS.length) % CHAPTERS.length];
const INHERIT_SHOT = CHAPTERS.map((_, i) => lastOf<Shot>(previous(i), "shot", previous(i).id as Shot));
const INHERIT_CURSOR = CHAPTERS.map((_, i) => lastOf<Point>(previous(i), "cur", { x: 92, y: 92 }));
const INHERIT_CAPTION = CHAPTERS.map((_, i) => lastOf<Caption>(previous(i), "say", previous(i).id as Caption));
/** The camera a chapter opens with: where the last camera move before it left it (the walkthrough ends on the whole App). */
const CAMERA_AFTER = CHAPTERS.reduce<(Camera | null)[]>((after, c, i) => {
  const cams = c.beats.filter((b) => b[1] === "cam");
  after.push(cams.length ? (cams.at(-1)![2] as Camera | null) : i > 0 ? after[i - 1] : null);
  return after;
}, []);
const INHERIT_VIEW = CHAPTERS.map((_, i) => view(CAMERA_AFTER[(i - 1 + CHAPTERS.length) % CHAPTERS.length]));

/** The typed lines as far as they stand at `k`: whole ones, and the one being written up to its last key. */
function typedPart(rows: Rect[], k: number): Point[] {
  const total = rows.reduce((sum, row) => sum + row.w, 0);
  const corners: Point[] = [];
  let left = total * k;
  for (const { x, y, w, h } of rows) {
    const right = x + Math.max(0, Math.min(w, left));
    corners.push({ x: right, y }, { x: right, y: y + h });
    left -= w;
  }
  const [first] = rows, last = rows.at(-1)!;
  return [{ x: first.x, y: first.y }, ...corners, { x: last.x, y: last.y + last.h }];
}

/** Moves a frame on by one beat that started `since` ms ago. */
function apply(f: Frame, beat: Beat, since: number) {
  const k = (dur: number) => ease(Math.min(1, since / dur));
  switch (beat[1]) {
    case "cam": {
      const a = f.view, b = view(beat[2]), e = k(beat[3]);
      f.view = { s: lerp(a.s, b.s, e), tx: lerp(a.tx, b.tx, e), ty: lerp(a.ty, b.ty, e) };
      break;
    }
    case "cur": {
      const e = k(beat[3]);
      f.cursor = { x: lerp(f.cursor.x, beat[2].x, e), y: lerp(f.cursor.y, beat[2].y, e) };
      break;
    }
    case "click":
      f.press = since < 130;
      f.ripple = since < 700 ? { ...f.cursor, k: since / 700 } : null;
      break;
    case "mark":
      if (beat[2]) { f.mark = beat[2]; f.markOn = Math.min(1, since / 350); }
      else f.markOn = Math.max(0, 1 - since / 300);
      break;
    case "shot":
      f.from = f.to; f.to = beat[2]; f.fade = Math.min(1, since / 200); f.typed = null;
      break;
    case "type":
      f.from = f.to; f.to = beat[2]; f.fade = 1; f.typed = typedPart(beat[3], Math.min(1, since / beat[4]));
      break;
    case "say":
      f.caption = beat[2];
  }
}

export function frameAt(time: number): Frame {
  const T = ((time % DURATION) + DURATION) % DURATION;
  let i = 0;
  while (i < CHAPTERS.length - 1 && T >= STARTS[i + 1]) i++;
  const c = CHAPTERS[i];
  const t = T - STARTS[i];
  const f: Frame = { step: i, progress: t / c.dur, caption: INHERIT_CAPTION[i], view: INHERIT_VIEW[i], cursor: INHERIT_CURSOR[i], press: false, ripple: null, mark: null, markOn: 0, from: INHERIT_SHOT[i], to: INHERIT_SHOT[i], fade: 1, typed: null };
  for (const beat of c.beats) {
    if (beat[0] > t) break;
    apply(f, beat, t - beat[0]);
  }
  return f;
}

/** A step's screen at rest: with reduced motion, and what a station picks then. */
export const stillFrame = (step: number): Frame => ({
  step, progress: 0, caption: CHAPTERS[step].id as Caption, view: view(null), cursor: { x: 92, y: 92 }, press: false, ripple: null, mark: null, markOn: 0,
  from: CHAPTERS[step].id as Shot, to: CHAPTERS[step].id as Shot, fade: 1, typed: null,
});

/** Where a station starts its step. */
export const seekTime = (step: number): number => STARTS[step];

/** Each shot's capture; all share the 50 px frame and the 1280 px App width, so one crop fits them. */
export const shotSrc = (shot: Shot, theme: "light" | "dark") => `/product/${shot}-${theme}.webp`;
export const SHOTS: Shot[] = ["factory", "factory-lines", "factory-typed", "factory-saved", "factory-task", "plan", "plan-screen", "implement", "implement-code", "verify-checking", "verify", "verify-screen", "approved", "pull-request"];
