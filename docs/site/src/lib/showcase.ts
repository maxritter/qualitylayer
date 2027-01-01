/**
 * The hero showcase's timeline: the App walking through the payments example on real captures, with a
 * camera, a cursor and highlights. An idea moves to an agent; you read the Plan and approve it, watch the
 * list, look into the code, read the result, approve it and create the pull request. Every frame is a pure function of time, so a
 * station can seek to its step and a capture can render any frame. Points and rectangles are
 * percentages of the App window (the capture without its 50 px frame); a camera is a centre and a zoom.
 *
 * Workflow positions come from tour-geometry.json, which the screenshot script measures on the page each
 * capture shows (tools/website-screenshots.mjs), so a refreshed capture moves the cursor and the
 * highlights with it. The camera has one close framing: the work area without the App's sidebar, the
 * step page and the conversation side by side, so its edge always falls between columns.
 */
import BOARD from "./board-geometry.json";
import GEOMETRY from "./tour-geometry.json";

export type Shot = "board-idea" | "board-planning" | "plan" | "plan-screen" | "implement" | "implement-code"
  | "verify" | "verify-proof" | "approved" | "pull-request";
export type Point = { x: number; y: number };
export type Rect = Point & { w: number; h: number };
export type Camera = Point & { s: number };
/** What the caption under the stage says: a workflow step, or the pull request after it. */
export type Caption = "board" | "plan" | "implement" | "verify" | "pull-request";
type Beat =
  | [number, "cam", Camera | null, number]
  | [number, "cur", Point, number]
  | [number, "click"]
  | [number, "mark", Rect | null]
  | [number, "shot", Shot]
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
const idea = windowRect(BOARD.idea);
const planning = windowRect(BOARD.planning);
const picked = centre(idea);
// The card lands where the agents lane shows it, which can be higher than the idea stood.
const dropped = { x: centre(planning).x, y: picked.y + planning.y - idea.y };
const same = (a: Camera, b: Camera) => Math.abs(a.y - b.y) < 0.01;
/** One highlight around two parts that belong together. */
const around = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/**
 * Board positions come from the handoff captured with record-showcase.mjs --board.
 * The walkthrough opens on the whole App and moves into the work area, where it stays: Code is a tab
 * beside the steps, so it opens under the same two rows. The approval in the header leads from step to
 * step. After the pull request it shows the whole App again.
 */
function build(): Chapter[] {
  const r = rect;
  const lead = around(r("plan", "title"), r("plan", "lead")), views = r("plan-screen", "views"), approvePlan = r("plan-screen", "approve", 3);
  const item = r("implement", "item", 1), code = r("implement", "code", 3), diff = shown(r("implement-code", "diff", -4));
  const facts = r("verify", "facts"), proof = r("verify-proof", "proof", 8), approve = r("verify-proof", "approve", 3);
  const create = r("approved", "create", 3), list = r("pull-request", "list", 3);
  // The cursor moves to point at what lights up, so it never rests on the button it clicked.
  const show = (at: number, target: Rect): Beat[] => [[at - 250, "cur", tip(target), 650], [at, "mark", target]];
  // Down to what sits low; nothing when it shows from the top.
  const down = (at: number, cam: Camera): Beat[] => (same(cam, TOP) ? [] : [[at, "cam", cam, 650]]);
  // To a button in the header: the highlight goes first, then the camera comes back up from `cam`.
  const press = (at: number, target: Rect, cam: Camera = TOP): Beat[] => [
    [at, "mark", null], ...(same(cam, TOP) ? [] : [[at + 50, "cam", TOP, 650] as Beat]),
    [at + 50, "cur", centre(target), 750], [at + 900, "click"]];
  const screenCam = work(views), itemCam = work(item), proofCam = work(proof), listCam = work(list);
  return [
    // Dragging an idea to With agents starts the Plan.
    { id: "plan", dur: 12400, beats: [
      [0, "shot", "board-idea"], [0, "say", "board"],
      [0, "cur", picked, 620], [180, "mark", windowRect(BOARD.idea, 3)],
      [700, "click"], [800, "cam", TOP, 750], [1150, "mark", null],
      [1400, "cur", dropped, 1100], [2500, "shot", "board-planning"],
      [2620, "mark", windowRect(BOARD.planning, 3)], [3480, "mark", null],
      [3670, "click"], [3900, "shot", "plan"], [3900, "say", "plan"],
      // The page from its title, then further down at the screen it draws.
      ...show(4900, lead),
      [6700, "mark", null], [6900, "shot", "plan-screen"], ...down(6900, screenCam),
      ...show(7700, views),
      ...press(10100, approvePlan, screenCam), [11200, "mark", approvePlan], [12050, "mark", null]] },
    { id: "implement", dur: 8600, beats: [
      [0, "shot", "implement"], [0, "say", "implement"],
      // The slices from the top, down at the task in work, then the code beside it while the agents build.
      ...down(900, itemCam), ...show(1700, item),
      ...press(3400, code, itemCam), [4400, "shot", "implement-code"],
      ...show(5000, diff),
      [8000, "mark", null]] },
    { id: "verify", dur: 14600, beats: [
      [0, "shot", "verify"], [0, "say", "verify"],
      ...show(1000, facts),
      [2700, "mark", null], [2900, "shot", "verify-proof"], ...down(2900, proofCam),
      ...show(3700, proof),
      // Approve saves the decision; Create pull request is the separate action that publishes.
      ...press(6000, approve, proofCam), [7000, "shot", "approved"],
      [7500, "mark", create], ...press(8600, create),
      [9600, "shot", "pull-request"], [9600, "say", "pull-request"],
      ...down(9800, listCam), ...show(10700, list),
      [12900, "mark", null], [13100, "cam", null, 1100]] },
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
  drag?: { card: Rect; dx: number; dy: number };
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

/** Moves a frame on by one beat that started `since` ms ago. */
function apply(f: Frame, beat: Beat, since: number) {
  const k = (dur: number) => ease(Math.min(1, since / dur));
  switch (beat[1]) {
    case "cam": {
      const a = f.view, b = view(beat[2]), e = k(beat[3]);
      f.view = { s: lerp(a.s, b.s, e), tx: lerp(a.tx, b.tx, e), ty: lerp(a.ty, b.ty, e) };
      return;
    }
    case "cur": {
      const e = k(beat[3]);
      f.cursor = { x: lerp(f.cursor.x, beat[2].x, e), y: lerp(f.cursor.y, beat[2].y, e) };
      return;
    }
    case "click":
      f.press = since < 130;
      f.ripple = since < 700 ? { ...f.cursor, k: since / 700 } : null;
      return;
    case "mark":
      if (beat[2]) { f.mark = beat[2]; f.markOn = Math.min(1, since / 350); }
      else f.markOn = Math.max(0, 1 - since / 300);
      return;
    case "shot":
      f.from = f.to; f.to = beat[2]; f.fade = Math.min(1, since / 200);
      return;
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
  const f: Frame = { step: i, progress: t / c.dur, caption: INHERIT_CAPTION[i], view: INHERIT_VIEW[i], cursor: INHERIT_CURSOR[i], press: false, ripple: null, mark: null, markOn: 0, from: INHERIT_SHOT[i], to: INHERIT_SHOT[i], fade: 1 };
  if (i === 0) {
    f.from = f.to = "board-idea";
    f.cursor = { x: picked.x - 6, y: picked.y + 7 };
  }
  for (const beat of c.beats) {
    if (beat[0] > t) break;
    apply(f, beat, t - beat[0]);
  }
  if (i === 0 && t >= 1400 && t < 2500) {
    f.drag = { card: idea, dx: f.cursor.x - picked.x, dy: f.cursor.y - picked.y };
    f.mark = { ...idea, x: idea.x + f.drag.dx, y: idea.y + f.drag.dy };
    f.markOn = 1;
    f.press = true;
  }
  return f;
}

/** A step's screen at rest: with reduced motion, and what a station picks then. */
export const stillFrame = (step: number): Frame => ({
  step, progress: 0, caption: CHAPTERS[step].id as Caption, view: view(null), cursor: { x: 92, y: 92 }, press: false, ripple: null, mark: null, markOn: 0,
  from: CHAPTERS[step].id as Shot, to: CHAPTERS[step].id as Shot, fade: 1,
});

/** Where a station starts its step: as its screen comes in. */
export function seekTime(step: number): number {
  const shot = CHAPTERS[step].beats.find((b) => b[1] === "shot" && b[2] === CHAPTERS[step].id);
  return STARTS[step] + (shot ? shot[0] : 0);
}

/** Each shot's capture; all share the 50 px frame and the 1280 px App width, so one crop fits them. */
export const shotSrc = (shot: Shot, theme: "light" | "dark") => `/product/${shot}-${theme}.webp`;
export const SHOTS: Shot[] = ["board-idea", "board-planning", "plan", "plan-screen", "implement", "implement-code", "verify", "verify-proof", "approved", "pull-request"];
