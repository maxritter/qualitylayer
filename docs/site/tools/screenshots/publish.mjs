import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DOCS_ALIASES, DOCS_SCENES } from "../capture-scenes.mjs";
import { TOUR_TARGETS, TOUR_WINDOW } from "./config.mjs";

async function stageTourGeometry({ site, reviewOutput, destination, output, shots }) {
  const tourShots = shots.filter((shot) => shot.tour);
  if (!tourShots.length) return null;
  const geometryPath = reviewOutput ? resolve(destination, "tour-geometry.json") : resolve(site, "src/lib/tour-geometry.json");
  const geometry = existsSync(geometryPath) ? JSON.parse(readFileSync(geometryPath, "utf8")) : { window: TOUR_WINDOW, shots: {} };
  const boxes = (t) => Object.values(t.targets).flat();
  for (const shot of tourShots.filter((r) => r.file.endsWith("-light.webp"))) {
    const dark = tourShots.find((other) => other.scene === shot.scene && other.file.endsWith("-dark.webp"));
    if (dark && boxes(dark.tour).some((v, i) => Math.abs(v - boxes(shot.tour)[i]) > 2)) {
      throw new Error(`${shot.scene}: the tour's boxes differ between the light and dark captures`);
    }
    geometry.shots[shot.scene] = shot.tour;
  }
  geometry.window = TOUR_WINDOW;
  for (const scene of Object.keys(geometry.shots)) if (!TOUR_TARGETS[scene]) delete geometry.shots[scene];
  await writeFile(resolve(output, "tour-geometry.json"), JSON.stringify(geometry, null, 1) + "\n");
  return { source: resolve(output, "tour-geometry.json"), target: geometryPath };
}

async function refreshDocsPictures({ repo, destination, shots }) {
  const docsImages = resolve(repo, "docs/docusaurus/static/img/app");
  let copied = 0;
  for (const shot of shots.filter((one) => !one.hero)) {
    for (const name of [shot.file, DOCS_ALIASES[shot.file]].filter(Boolean)) {
      const shouldCopy = existsSync(resolve(docsImages, name)) || DOCS_SCENES.includes(shot.scene) || name.startsWith("chat-");
      if (shouldCopy) {
        await copyFile(resolve(destination, shot.file), resolve(docsImages, name));
        copied++;
      }
    }
  }
  console.log("docs: refreshed " + copied + " pictures in docs/docusaurus/static/img/app");
}

/** Puts the pictures in place once every scene has worked: a failed run leaves the last good ones. */
export async function publish(opts) {
  const { site, reviewOutput, destination, output, shots, runtimeErrors } = opts;
  if (runtimeErrors.length) throw new Error("The App reported errors while its pictures were taken:\n" + runtimeErrors.join("\n"));
  const heroFolder = reviewOutput ? resolve(destination, "hero") : resolve(site, "public/hero");
  const files = shots.map((shot) => ({
    source: resolve(output, shot.hero ? "hero" : "", shot.file),
    target: resolve(shot.hero ? heroFolder : destination, shot.file),
  }));
  const geometryFile = await stageTourGeometry(opts);
  if (geometryFile) files.push(geometryFile);
  for (const { source, target } of files) {
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target + ".capture-tmp");
    await rename(target + ".capture-tmp", target);
  }
  if (!reviewOutput) await refreshDocsPictures(opts);
}
