import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// A live docs server uses .docusaurus; production must not overwrite its routes.
const cli = fileURLToPath(new URL("../node_modules/@docusaurus/core/bin/docusaurus.mjs", import.meta.url));
// The blueprint pages are generated: a build refuses pages that differ from factory/blueprints.
const check = spawnSync(process.execPath, [fileURLToPath(new URL("blueprint-pages.mjs", import.meta.url)), "--check"], { stdio: "inherit" });
if (check.status !== 0) process.exit(check.status ?? 1);

const result = spawnSync(process.execPath, [cli, "build", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, DOCUSAURUS_GENERATED_FILES_DIR_NAME: ".docusaurus-build" },
});
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
