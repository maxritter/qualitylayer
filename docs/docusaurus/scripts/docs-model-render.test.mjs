// The docs model renderer (qualitylayer/artifacts/site/website-model/docs/render.mjs) in a small temporary
// repository: three guides, a README and the real icons, so no real page is read or written.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../../", import.meta.url));

/** The built page of a guide with this text. */
function render(guide) {
  const root = mkdtempSync(join(tmpdir(), "docs-model-"));
  try {
    const model = "qualitylayer/artifacts/site/website-model/docs";
    const write = (path, text) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    for (const path of [`${model}/render.mjs`, "docs/docusaurus/src/components/kit/icons.tsx"]) write(path, readFileSync(join(repository, path)));
    write(`${model}/assets.json`, "{}");
    cpSync(join(repository, model, "assets"), join(root, model, "assets"), { recursive: true });
    for (const state of ["", "-loading", "-error", "-history", "-history-error"]) write(`${model}/changelog${state}.html`, '<nav class="docs-nav"></nav>');
    write("README.md", "# QualityLayer\n");
    write("LICENSE", "Licence text\n");
    for (const name of ["intro", "install"]) write(`docs/docusaurus/docs/${name}.mdx`, `---\ntitle: ${name}\n---\n`);
    write("docs/docusaurus/docs/kit.mdx", guide);
    symlinkSync(join(repository, "qualitylayer/node_modules"), join(root, "qualitylayer/node_modules"), "junction");
    const result = spawnSync(process.execPath, [join(root, model, "render.mjs")], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return readFileSync(join(root, model, "built/kit.html"), "utf8");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("an .mdx guide's kit renders as cards, steps, callouts, tabs, a flow and next steps", () => {
  const page = render([
    "---", `title: Kit page`, "mdx:", "  format: mdx", "---", "",
    'import { Card, CardGroup, Steps, Step, Tip, Tabs, Tab, Flow, NextSteps } from "@site/src/components/kit";', "",
    "Lead with **bold**.", "",
    "## Cards {#cards}", "",
    '<CardGroup cols={2}>', '  <Card title="Plan" icon="network" tone="plan" href="/docs/install#cli">Reads **the code**.</Card>', '  <Card title="Plain">One line.</Card>', "</CardGroup>", "",
    "<Steps>", '  <Step title="First">Do `this`.</Step>', '  <Step title="Second">', "", "```text", "<Step> stays code", "```", "", "  </Step>", "</Steps>", "",
    "<Tip>A [link](install.md).</Tip>", "",
    '<Tabs groupId="where">', '  <Tab value="app" label="In the App">Choose **+**.</Tab>', '  <Tab value="agent" label="In my own agent">', "", "Ask in plain words.", "", "  </Tab>", "</Tabs>", "",
    '<Flow label="Laptop to machine" nodes={[{ icon: "laptop", label: "Laptop" }, { icon: "server", label: "Machine", detail: "Runs it" }]} via={["ssh"]} />', "",
    '<NextSteps items={[{ title: "Install", href: "/docs/install", text: "Get the App." }, { title: "Overview", href: "/docs", text: "Start." }]} />', "",
  ].join("\n"));
  assert.doesNotMatch(page, /import \{|&lt;Card|<Card\b/);
  assert.match(page, /<h2 id="cards">Cards<\/h2>/);
  assert.match(page, /<div class="kit-cards kit-cols-2"><a class="kit-card kit-card-link" href="install\.html#cli">.*kit-plan.*<svg.*Reads <strong>the code<\/strong>/);
  assert.match(page, /<ol class="kit-steps"><li class="kit-step"><p class="kit-step-title">First<\/p><div class="kit-step-body">Do <code>this<\/code>\.<\/div><\/li>/);
  assert.match(page, /&lt;Step&gt; stays code/);
  assert.match(page, /kit-callout kit-tip.*<a href="install\.html">link<\/a>/);
  assert.match(page, /data-group="where".*aria-selected="true" data-value="app">In the App<\/button>.*In my own agent.*<div class="kit-panel"[^>]*>Choose <strong>\+<\/strong>\.<\/div><div class="kit-panel"[^>]* hidden><p>Ask in plain words\.<\/p>/s);
  assert.match(page, /<figure class="kit-flow" aria-label="Laptop to machine">.*kit-flow-via">ssh<.*Runs it/);
  assert.match(page, /kit-next.*href="install\.html".*href="intro\.html"/);
});
