// npm run media:check: every picture of the App is there, and the docs show the same one as the website.
// Pictures are retaken by hand, only for what changed: npm run screenshots -- --only <scenes>
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CAPTURE_SCENES, DESKTOP_HERO_FILES, DOCS_ALIASES, HERO_FILES, sceneFiles } from "./capture-scenes.mjs";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const docs = resolve(site, "../docusaurus/static/img/app");
const hero = new Set([...HERO_FILES, ...DESKTOP_HERO_FILES]);
const files = CAPTURE_SCENES.flatMap(sceneFiles);
const problems = [];

for (const file of files) {
  const path = resolve(site, hero.has(file) ? "public/hero" : "public/product", file);
  if (!existsSync(path)) { problems.push(`${file} is missing`); continue; }
  if (hero.has(file)) continue;
  for (const name of [file, DOCS_ALIASES[file]].filter(Boolean)) {
    const copy = resolve(docs, name);
    if (existsSync(copy) && !readFileSync(copy).equals(readFileSync(path))) problems.push(`the docs show another ${name}`);
  }
}

for (const problem of problems) console.error(problem);
console.log(problems.length ? "Take them again: npm run screenshots -- --only <scenes>" : `All ${files.length} pictures are in place`);
process.exitCode = problems.length ? 1 : 0;
