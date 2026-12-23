import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const site = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, site), "utf8");
const json = (path: string) => JSON.parse(read(path));

const source = read("build-all.sh");
const deploy = read("tools/build-deploy.sh");
const combination = source.split('echo "=== Combining outputs ==="')[1]
  ?.split('echo "=== Adding Web Analytics to Docusaurus pages ==="')[0];
if (!combination) throw new Error("The combined build section is missing");
const indexNow = deploy.split('echo "=== IndexNow ==="')[1];
if (!indexNow) throw new Error("The IndexNow section is missing");

describe("combined website assets", () => {
  it.each([false, true])("keeps docs image URLs and existing site assets with img directory present=%s", (existingImages) => {
    const root = mkdtempSync(join(tmpdir(), "ql-combined-assets-"));
    const site = join(root, "site"), docs = join(root, "docusaurus");
    const dist = join(site, "dist"), build = join(docs, "build");
    const files = {
      "docs/install.html": "<h1>Install</h1>",
      "docs.html": "<h1>Documentation</h1>",
      "assets/js/docs.js": "window.docsFixture = true;",
      "img/qualitylayer-mark.svg": '<svg aria-label="QualityLayer light"/>',
      "img/qualitylayer-mark-dark.svg": '<svg aria-label="QualityLayer dark"/>',
      "img/diagrams/architecture-light.svg": '<svg aria-label="Architecture"/>',
    };
    try {
      mkdirSync(join(dist, "assets"), { recursive: true });
      writeFileSync(join(dist, "assets/site.js"), "existing site script");
      if (existingImages) {
        mkdirSync(join(dist, "img/authors"), { recursive: true });
        writeFileSync(join(dist, "img/authors/portrait.webp"), new Uint8Array([1, 3, 7, 9]));
      }
      for (const [file, bytes] of Object.entries(files)) {
        mkdirSync(join(build, file, ".."), { recursive: true });
        writeFileSync(join(build, file), bytes);
      }
      execFileSync("bash", ["-ec", combination], { env: { ...process.env, SITE_DIR: site, DOCUSAURUS_DIR: docs } });
      for (const [file, bytes] of Object.entries(files)) expect(readFileSync(join(dist, file), "utf8"), file).toBe(bytes);
      expect(existsSync(join(dist, "img/img"))).toBe(false);
      expect(readFileSync(join(dist, "assets/site.js"), "utf8")).toBe("existing site script");
      if (existingImages) expect([...readFileSync(join(dist, "img/authors/portrait.webp"))]).toEqual([1, 3, 7, 9]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("public website build", () => {
  it("disables automatic Git deployments for all branches before any ignored-build script runs", () => {
    expect(json("vercel.json").git.deploymentEnabled).toBe(false);
  });

  it("builds from public inputs only", () => {
    for (const marker of ["compile-shared-api", "indexnow", "IndexNow", "VERCEL", "api/", "verify-csp-hash", "vercel.json"]) expect(source, marker).not.toContain(marker);
    const config = read("vite.config.ts");
    const imports = [...config.matchAll(/from "(\.[^"]+)"/g)].map((match) => match[1]);
    expect(imports.sort()).toEqual(["./vite-plugin-cockpit.ts", "./vite-plugin-prerender.ts", "./vite-plugin-sitemap.ts"]);
    expect(config).not.toMatch(/indexnow/i);
  });
});

describe("production assembly", () => {
  it("is what Vercel runs, around the public build", () => {
    expect(json("vercel.json").buildCommand).toBe("bash tools/build-deploy.sh");
    expect(deploy).toContain('bash "$SITE_DIR/build-all.sh"');
    const at = (step: string) => deploy.indexOf(step);
    expect(at('bash "$SITE_DIR/build-all.sh"')).toBeLessThan(at("verify-csp-hash.mjs"));
    expect(at("verify-csp-hash.mjs")).toBeLessThan(at("compile-shared-api.mjs"));
    expect(at("compile-shared-api.mjs")).toBeLessThan(at("indexnow-submit.mjs"));
  });

  it("lets a page with a script policy ship only the inline scripts the policy names", () => {
    const root = mkdtempSync(join(tmpdir(), "ql-csp-"));
    try {
      const check = (html: string | null, policy = "script-src 'self'") => {
        rmSync(join(root, "dist"), { recursive: true, force: true });
        mkdirSync(join(root, "dist"), { recursive: true });
        if (html !== null) writeFileSync(join(root, "dist/open.html"), html);
        writeFileSync(join(root, "vercel.json"), JSON.stringify({ headers: [{ source: "/open/(.*)", headers: [{ key: "Content-Security-Policy", value: policy }] }] }));
        return spawnSync(process.execPath, [new URL("tools/verify-csp-hash.mjs", site).pathname, root], { encoding: "utf8" }).status;
      };
      expect(check('<script type="module" src="/a.js"></script><script type="application/ld+json">{}</script>')).toBe(0);
      expect(check("<script>go()</script>")).toBe(1);
      expect(check("<script>go()</script>", `script-src 'self' 'sha256-${createHash("sha256").update("go()").digest("base64")}'`)).toBe(0);
      expect(check(null)).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function submissions(env: Record<string, string>, docsSitemap = true): string[] {
    const root = mkdtempSync(join(tmpdir(), "ql-indexnow-"));
    try {
      const log = join(root, "calls.log");
      mkdirSync(join(root, "tools"));
      mkdirSync(join(root, "dist/docs"), { recursive: true });
      writeFileSync(join(root, "tools/indexnow-submit.mjs"), `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(" ") + "\\n");`);
      if (docsSitemap) writeFileSync(join(root, "dist/docs/sitemap.xml"), "<urlset/>");
      const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(VERCEL_ENV|INDEXNOW_)/.test(name)));
      execFileSync("bash", ["-ec", indexNow], { env: { ...clean, ...env, SITE_DIR: root, DIST: join(root, "dist") }, stdio: "pipe" });
      return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => line.replaceAll(root, "<site>")) : [];
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  const all = [
    "<site>/dist/sitemap-pages.xml --root <site>/dist",
    "<site>/dist/docs/sitemap.xml --filter /blog/ --root <site>/dist",
    "<site>/dist/docs/sitemap.xml --filter /docs/ --root <site>/dist",
  ];

  it("does not submit during a local build", () => expect(submissions({})).toEqual([]));
  it("submits the pages, blog and docs in a production deploy", () => expect(submissions({ VERCEL_ENV: "production" })).toEqual(all));
  it("submits when explicitly enabled", () => expect(submissions({ INDEXNOW_SUBMIT: "1" })).toEqual(all));
  it("submits the pages alone when the docs sitemap is missing", () => expect(submissions({ VERCEL_ENV: "production" }, false)).toEqual(all.slice(0, 1)));
});

describe("IndexNow submitter", () => {
  function submit(env: Record<string, string>, root: string): string {
    const dir = mkdtempSync(join(tmpdir(), "ql-indexnow-submit-"));
    try {
      writeFileSync(join(dir, "sitemap.xml"), "<urlset><url><loc>https://qualitylayer.dev/pricing</loc></url></urlset>");
      return execFileSync(process.execPath, [new URL("indexnow-submit.mjs", import.meta.url).pathname, join(dir, "sitemap.xml"), "--root", join(dir, root)], { env: { ...process.env, ...env }, encoding: "utf8" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("keeps the disable override authoritative", () => expect(submit({ INDEXNOW_DISABLE: "1" }, ".")).toContain("IndexNow skipped (INDEXNOW_DISABLE=1)"));
  it("stops before sending when the published key file is missing", () => expect(submit({ INDEXNOW_DISABLE: "" }, "missing")).toContain("key file 4cfdecbb7e7995c71fc905bcdf607b8e.txt missing"));
});
