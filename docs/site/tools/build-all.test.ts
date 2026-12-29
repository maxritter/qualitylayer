import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const site = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, site), "utf8");

const source = read("build-all.sh");
const deploy = read("tools/build-deploy.sh");
const combination = source.split('echo "=== Combining outputs ==="')[1]
  ?.split('echo "=== Adding Web Analytics to Docusaurus pages ==="')[0];
if (!combination) throw new Error("The combined build section is missing");
const indexNow = deploy.split('echo "=== IndexNow ==="')[1];
if (!indexNow) throw new Error("The IndexNow section is missing");

describe("public website build", () => {
  it("builds from public inputs only", () => {
    for (const marker of ["compile-shared-api", "indexnow", "IndexNow", "VERCEL", "api/", "verify-csp-hash", "vercel.json"]) expect(source, marker).not.toContain(marker);
    const config = read("vite.config.ts");
    const imports = [...config.matchAll(/from "(\.[^"]+)"/g)].map((match) => match[1]);
    expect(imports.sort()).toEqual(["./vite-plugin-cockpit.ts", "./vite-plugin-prerender.ts", "./vite-plugin-sitemap.ts"]);
    expect(config).not.toMatch(/indexnow/i);
  });
});

describe("production assembly", () => {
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
});
