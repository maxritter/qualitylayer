import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import RECORDED from "./showcase-shots.json";
import { CHAPTERS, DURATION, SHOTS, STARTS, frameAt, seekTime, shotSrc } from "./showcase";
import { ShowcasePlayer } from "./showcase-player";
import { WORKFLOW_STEPS } from "./steps";

it("plays one chapter per workflow step, in order, back to back", () => {
  expect(CHAPTERS.map((c) => c.id)).toEqual(WORKFLOW_STEPS.map((s) => s.id));
  expect(STARTS[0]).toBe(0);
  expect(STARTS.at(-1)! + CHAPTERS.at(-1)!.dur).toBe(DURATION);
  for (const [i, start] of STARTS.entries()) expect(frameAt(start + 1).step).toBe(i);
});

it("zooms only as far as the work area beside the App's sidebar, and ends on the whole window", () => {
  for (const c of CHAPTERS) {
    const cams = c.beats.filter((b) => b[1] === "cam");
    for (const b of cams) if (b[2]) expect((b[2] as { s: number }).s).toBeLessThanOrEqual(1.3);
    for (const b of cams) expect(b[0] + (b[3] as number)).toBeLessThanOrEqual(c.dur);
  }
  expect(frameAt(DURATION - 1).view).toEqual({ s: 1, tx: 0, ty: 0 });
});

it("keeps the card or step in view at the first click", () => {
  for (const start of STARTS) {
    const f = frameAt(start + 700);
    expect(f.press).toBe(true);
    expect(f.cursor.y).toBeGreaterThanOrEqual(-f.view.ty / f.view.s);
  }
});

it("never moves the camera outside the window", () => {
  for (let t = 0; t < DURATION; t += 50) {
    const { view: v } = frameAt(t);
    expect(v.tx).toBeLessThanOrEqual(0);
    expect(v.ty).toBeLessThanOrEqual(0);
    expect(v.tx).toBeGreaterThanOrEqual(100 - 100 * v.s - 1e-9);
    expect(v.ty).toBeGreaterThanOrEqual(100 - 100 * v.s - 1e-9);
  }
});

it("shows each step on its own screen, followed by the pull request", () => {
  for (const [i, c] of CHAPTERS.entries()) expect(frameAt(seekTime(i) + 400).to).toBe(c.id);
  const review = CHAPTERS.findIndex((c) => c.id === "verify");
  const shots = new Set<string>();
  for (let t = STARTS[review] + 900; t < STARTS[review] + CHAPTERS[review].dur; t += 100) shots.add(frameAt(t).to);
  expect([...shots]).toEqual(["verify", "pull-request"]);
});

it("keeps Verify after approval until the separate Pull request action", () => {
  const index = CHAPTERS.findIndex((c) => c.id === "verify");
  const chapter = CHAPTERS[index];
  const actions = chapter.beats.filter((b) => b[1] === "click" && b[0] > 1000);
  expect(actions).toHaveLength(2);
  const [approval, request] = actions.map((b) => frameAt(STARTS[index] + b[0]));
  expect(approval.to).toBe("verify");
  expect(request.to).toBe("verify");
  expect(approval.cursor.x).toBeGreaterThan(request.cursor.x);
  const landing = chapter.beats.find((b) => b[1] === "shot" && b[2] === "pull-request")!;
  expect(landing[0]).toBeGreaterThan(actions[1][0]);
  expect(frameAt(STARTS[index] + landing[0] - 1).caption).toBe("verify");
  expect(frameAt(STARTS[index] + landing[0]).caption).toBe("pull-request");
});

it("keeps every highlight and click inside the part of the window the camera shows", () => {
  for (let t = 0; t < DURATION; t += 50) {
    const f = frameAt(t);
    const left = -f.view.tx / f.view.s, top = -f.view.ty / f.view.s, size = 100 / f.view.s;
    if (f.mark && f.markOn > 0.99) {
      expect(f.mark.x).toBeGreaterThanOrEqual(left - 0.5);
      expect(f.mark.y).toBeGreaterThanOrEqual(top - 0.5);
      expect(f.mark.x + f.mark.w).toBeLessThanOrEqual(left + size + 0.5);
      expect(f.mark.y + f.mark.h).toBeLessThanOrEqual(top + size + 0.5);
    }
    if (f.press) for (const v of [f.cursor.x - left, f.cursor.y - top]) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(size);
    }
  }
});

it("captions each step and, after Approve, the pull request", () => {
  const said = new Set<string>();
  for (let t = 0; t < DURATION; t += 100) said.add(frameAt(t).caption);
  expect([...said].sort()).toEqual([...WORKFLOW_STEPS.map((s) => s.id), "board", "pull-request"].sort());
});

it("loops: the time wraps around the whole walkthrough", () => {
  expect(frameAt(DURATION + 10)).toEqual(frameAt(10));
  expect(frameAt(-10)).toEqual(frameAt(DURATION - 10));
});

it("plays on the captures its positions were set against", () => {
  // The positions come from tour-geometry.json, measured with these captures. When one changes (a
  // screenshot refresh), play the hero and its card in both themes, then re-record the README
  // animation with `node tools/record-showcase.mjs`, which records the new hashes.
  const site = join(__dirname, "../..");
  const now = Object.fromEntries(SHOTS.flatMap((s) => (["light", "dark"] as const).map((t) => {
    const file = `public${shotSrc(s, t)}`;
    return [file, createHash("sha256").update(readFileSync(join(site, file))).digest("hex")];
  })));
  expect(now, "A walkthrough capture changed: check src/lib/showcase.ts against it and run tools/record-showcase.mjs").toEqual(RECORDED);
});

it("takes the billing idea from Board into Plan without changing step navigation", () => {
  expect(frameAt(0).to).toBe("board-idea");
  expect(frameAt(700).caption).toBe("board");
  const moving = frameAt(1950);
  expect(moving.drag?.dx).toBeGreaterThan(0);
  expect(moving.press).toBe(true);
  // The card is let go where the next picture shows it.
  const landing = frameAt(2499).mark!, landed = frameAt(3000).mark!;
  expect(Math.abs(landing.x - landed.x)).toBeLessThan(1);
  expect(Math.abs(landing.y - landed.y)).toBeLessThan(1);
  expect(frameAt(3000).to).toBe("board-planning");
  expect(frameAt(3000).drag).toBeUndefined();
  expect(frameAt(seekTime(0)).to).toBe("plan");
  expect(frameAt(seekTime(0)).caption).toBe("plan");
});

it("shares the Board handoff between players and respects reduced motion on direct step selection", () => {
  const player = new ShowcasePlayer();
  const shown: string[] = [];
  const detach = player.attach(({ time, still }) => {
    shown.push(still === null ? frameAt(time).to : CHAPTERS[still].id);
  });
  player.render(2950);
  expect(player.isPlaying()).toBe(false);
  player.seek(0);
  expect(player.isPlaying()).toBe(true);
  player.reduced = true;
  player.setPlaying(false);
  player.seek(1);
  expect(player.isPlaying()).toBe(false);
  detach();
  player.seek(2);
  expect(shown).toEqual(["board-idea", "board-planning", "plan", "implement"]);
});
