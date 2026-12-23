import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ResolvedConfig } from "vite";
import { describe, expect, it } from "vitest";
import prerenderPlugin from "./vite-plugin-prerender";

describe("prerender environment", () => {
  it.each(["production", "development"])("uses the %s environment in the generated HTML", async (mode) => {
    const root = await mkdtemp(path.join(tmpdir(), "ql-prerender-mode-"));
    try {
      await mkdir(path.join(root, "src"));
      await mkdir(path.join(root, "dist/.vite"), { recursive: true });
      await writeFile(path.join(root, ".env.production"), "VITE_DOWNLOAD_URL=https://example.test/production\n");
      await writeFile(path.join(root, ".env.development"), "VITE_DOWNLOAD_URL=https://example.test/development\n");
      await writeFile(path.join(root, "src/prerender.tsx"), 'export const render = () => ({ head: "", body: `<a href="${import.meta.env.VITE_DOWNLOAD_URL}">Download</a>` });');
      await writeFile(path.join(root, "dist/index.html"), '<html><head></head><body><div id="root"></div></body></html>');
      await writeFile(path.join(root, "dist/.vite/manifest.json"), "{}");
      const plugin = prerenderPlugin();
      const resolved = plugin.configResolved as (config: ResolvedConfig) => void;
      const close = plugin.closeBundle as () => Promise<void>;
      resolved({ root, mode, build: { outDir: "dist" } } as ResolvedConfig);
      await close();
      const html = await readFile(path.join(root, "dist/download.html"), "utf8");
      expect(html).toContain(`href="https://example.test/${mode}"`);
      expect(html).toContain("Download");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
