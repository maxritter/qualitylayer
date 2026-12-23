// The static changelog feed is written in pages of 100, each naming the next, so the changelog's
// "Load earlier releases" reaches the whole history.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = resolve(__dirname, "../../../../.github/scripts/write-app-feeds.py");
let dir = "";
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

const release = (n: number) => ({
  tag_name: `v13.0.${n}`,
  draft: false,
  prerelease: false,
  body: `- Note ${n}.`,
  published_at: `2026-10-${String(1 + (n % 28)).padStart(2, "0")}T08:00:00Z`,
  assets: [{ name: "latest.json" }],
  manifest: { version: `13.0.${n}`, platforms: {} },
});

function writeFeeds(count: number) {
  dir = mkdtempSync(join(tmpdir(), "ql-app-feeds-"));
  const saved = join(dir, "releases-in.json");
  writeFileSync(saved, JSON.stringify(Array.from({ length: count }, (_, n) => release(n))));
  const out = join(dir, "app");
  const run = spawnSync("python3", [SCRIPT, "--out", out, "--releases-json", saved], { encoding: "utf8" });
  expect(run.status, run.stderr).toBe(0);
  const read = (name: string) => JSON.parse(readFileSync(join(out, name), "utf8"));
  return { out, read };
}

describe("write-app-feeds.py release pages", () => {
  it("splits 250 releases into three linked pages, newest first, with each page's dates", () => {
    const { out, read } = writeFeeds(250);
    const [first, second, third] = [read("releases.json"), read("releases-2.json"), read("releases-3.json")];
    expect([first.notes.length, second.notes.length, third.notes.length]).toEqual([100, 100, 50]);
    expect([first.nextPage, second.nextPage, third.nextPage]).toEqual([2, 3, null]);
    expect(first.notes[0].version).toBe("13.0.249");
    expect(second.notes[0].version).toBe("13.0.149");
    expect(third.notes.at(-1).version).toBe("13.0.0");
    for (const page of [first, second, third])
      for (const note of page.notes) expect(page.releases[note.version]).toMatch(/^2026-10-\d\dT08:00:00Z$/);
    expect(readdirSync(out).filter(name => name.startsWith("releases")).sort()).toEqual(["releases-2.json", "releases-3.json", "releases.json"]);
  });

  it("a short history is one page with no next page, and old extra pages are removed", () => {
    const { out, read } = writeFeeds(250);
    writeFileSync(join(dir, "releases-in.json"), JSON.stringify([release(1), release(2)]));
    const run = spawnSync("python3", [SCRIPT, "--out", out, "--releases-json", join(dir, "releases-in.json")], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    expect(read("releases.json")).toMatchObject({ nextPage: null });
    expect(read("releases.json").notes).toHaveLength(2);
    expect(readdirSync(out).filter(name => name.startsWith("releases"))).toEqual(["releases.json"]);
  });
});
