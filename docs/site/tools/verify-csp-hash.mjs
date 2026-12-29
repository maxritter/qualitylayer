#!/usr/bin/env node
// Verify that every page whose Content-Security-Policy in vercel.json limits scripts allows the inline
// scripts it was built with. Run after `vite build`. Fail-closed: any drift exits non-zero before deploy.
//   node tools/verify-csp-hash.mjs [site folder with vercel.json and dist/]

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = resolve(process.argv[2] ?? resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const problems = [];
let pages = 0;

for (const { source, headers } of JSON.parse(readFileSync(resolve(SITE, "vercel.json"), "utf8")).headers) {
  const scriptSrc = headers.find((h) => h.key === "Content-Security-Policy")?.value.match(/script-src ([^;]+)/)?.[1];
  if (!scriptSrc) continue;
  // "/open/(.*)" is served by one built page, dist/open.html.
  const page = `dist/${source.replace(/^\/|\/\(\.\*\)$/g, "") || "index"}.html`;
  if (!existsSync(resolve(SITE, page))) {
    problems.push(`${source}: ${page} was not built`);
    continue;
  }
  pages++;
  // Blocks with src, and data such as application/ld+json, are not inline scripts.
  const blocks = [...readFileSync(resolve(SITE, page), "utf8").matchAll(/<script([^>]*)>([\s\S]*?)<\/script[^>]*>/gi)]
    .filter(([, attributes]) => !/\ssrc=/.test(attributes) && !/\stype="application\/(ld\+)?json"/.test(attributes));
  const built = blocks.map(([, , body]) => createHash("sha256").update(body, "utf8").digest("base64"));
  const allowed = [...scriptSrc.matchAll(/'sha256-([A-Za-z0-9+/=]+)'/g)].map((m) => m[1]);
  for (const hash of built.filter((h) => !allowed.includes(h))) problems.push(`${source}: missing from the CSP 'sha256-${hash}'`);
  for (const hash of allowed.filter((h) => !built.includes(h))) problems.push(`${source}: stale in the CSP 'sha256-${hash}'`);
}

if (pages === 0 && problems.length === 0) problems.push("no page in vercel.json limits its scripts");
if (problems.length) {
  for (const problem of problems) console.error(`verify-csp-hash: ${problem}`);
  process.exit(1);
}
console.log(`verify-csp-hash: OK (${pages} page(s) with a script policy, all inline scripts allowed)`);
