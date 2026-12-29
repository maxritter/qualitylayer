import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import RECORDED from "./showcase-shots.json";
import { DURATION, SHOTS, frameAt, shotSrc } from "./showcase";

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
