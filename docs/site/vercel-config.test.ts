import { readdirSync, readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import { describe, expect, it } from "vitest";
import { PUBLIC_PAGES } from "./src/lib/seo";

/**
 * This evaluates vercel.json's redirect and rewrite rules the way Vercel does, in order, first
 * match wins: `:name` is one segment, `:name*` the rest, a parenthesised group is a raw regular
 * expression, `$1` and `:name` fill a destination. An API file with a fixed path is served before
 * any rewrite; a dynamic one (`[task].ts`) only after the rewrites, so a catch-all rewrite would
 * hide it. It is an approximation of Vercel's matcher, enough for the rules this file holds; the
 * deployed check (scripts/check-deploy.sh) is the real one.
 */

type Rule = {
  source: string;
  destination: string;
  permanent?: boolean;
  statusCode?: number;
  has?: { type: string; key: string; value?: string }[];
};
/** Prerendered pages outside the sitemap, and the files the release writes into public/app/ for the App's updater and the download page. */
const STATIC_FILES = new Set(["/billing", "/checkout/success", "/app/latest.json", "/app/latest-beta.json", "/app/downloads.json", "/app/releases.json"]);
const config = JSON.parse(readFileSync(new URL("./vercel.json", import.meta.url), "utf8")) as {
  regions: string[];
  redirects: Rule[];
  rewrites: Rule[];
  headers: { source: string; headers: { key: string; value: string }[] }[];
};

/** A file in api/ that Vercel deploys as a function: not a test, and not under a folder or named with a leading underscore (`_lib`, `__fixture__`). */
const isHandler = (file: string) =>
  file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.split("/").some((part) => part.startsWith("_"));

/** The deployed API routes, one per file in api/: a `[name]` segment matches any one segment. */
const apiRoutes = readdirSync(new URL("./api", import.meta.url), { recursive: true, encoding: "utf8" })
  .filter(isHandler)
  .map((file) => {
    const route = `/api/${file.replace(/\.ts$/, "")}`;
    return { dynamic: route.includes("["), regex: new RegExp(`^${route.replace(/\[[^\]]+\]/g, "[^/]+")}$`) };
  });
const apiRoute = (path: string, dynamic: boolean) =>
  apiRoutes.some((route) => route.dynamic === dynamic && route.regex.test(path.split("?")[0] as string));

const blogRoutes = new Set(["/blog", ...readdirSync(new URL("../docusaurus/blog", import.meta.url))
  .filter((file) => /\.mdx?$/.test(file))
  .map((file) => {
    const markdown = readFileSync(new URL(`../docusaurus/blog/${file}`, import.meta.url), "utf8");
    return `/blog/${markdown.match(/^slug:\s*(.+)$/m)?.[1] ?? file.replace(/^\d{4}-\d\d-\d\d-/, "").replace(/\.mdx?$/, "")}`;
  })]);

function compile(source: string): { regex: RegExp; names: string[] } {
  const names: string[] = [];
  let out = "";
  for (let i = 0; i < source.length; ) {
    const char = source[i] as string;
    if (char === "(") {
      // A raw group, copied to its matching close parenthesis.
      let depth = 0;
      let j = i;
      for (; j < source.length; j++) {
        if (source[j] === "\\") j++;
        else if (source[j] === "(") depth++;
        else if (source[j] === ")" && --depth === 0) break;
      }
      names.push(String(names.length + 1));
      out += source.slice(i, j + 1);
      i = j + 1;
    } else if (char === ":") {
      const name = /^:([A-Za-z_]+)(\*?)/.exec(source.slice(i));
      if (name === null) throw new Error(`bad source ${source}`);
      names.push(name[1] as string);
      out += name[2] === "*" ? "(.*)" : "([^/]+)";
      i += name[0].length;
    } else {
      out += char.replace(/[.+?^${}|[\]\\]/g, "\\$&");
      i++;
    }
  }
  return { regex: new RegExp(`^${out}$`), names };
}

function fill(destination: string, names: string[], groups: string[]): string {
  let out = destination;
  names.forEach((name, index) => {
    out = out.replaceAll(`:${name}*`, groups[index] ?? "").replaceAll(`:${name}`, groups[index] ?? "");
  });
  return out.replace(/\$(\d)/g, (_, digit: string) => groups[Number(digit) - 1] ?? "");
}

type Answer =
  | { kind: "redirect"; status: number; location: string }
  | { kind: "function" }
  | { kind: "rewrite"; to: string }
  | { kind: "static" }
  | { kind: "none" };

/** Whether a rule's `has` conditions hold; only query conditions are used here. */
function holds(rule: Rule, query: URLSearchParams): boolean {
  return (rule.has ?? []).every((condition) => condition.type === "query" && (condition.value === undefined ? query.has(condition.key) : query.get(condition.key) === condition.value));
}

function answer(url: string): Answer {
  const [path, search = ""] = url.split("?") as [string, string?];
  const query = new URLSearchParams(search);
  for (const rule of config.redirects) {
    const { regex, names } = compile(rule.source);
    const hit = regex.exec(path);
    if (hit === null || !holds(rule, query)) continue;
    return {
      kind: "redirect",
      status: rule.statusCode ?? (rule.permanent === true ? 308 : 307),
      location: fill(rule.destination, names, hit.slice(1)),
    };
  }
  if (apiRoute(path, false)) return { kind: "function" };
  if (Object.hasOwn(PUBLIC_PAGES, path) || blogRoutes.has(path) || STATIC_FILES.has(path)) return { kind: "static" };
  for (const rule of config.rewrites) {
    const { regex, names } = compile(rule.source);
    const hit = regex.exec(path);
    if (hit !== null) {
      return { kind: "rewrite", to: fill(rule.destination, names, hit.slice(1)) };
    }
  }
  if (apiRoute(path, true)) return { kind: "function" };
  return { kind: "none" };
}

describe("no Pilot Shell host is left", () => {
  it("serves the install scripts from the QualityLayer release repository's main branch", () => {
    for (const script of ["install.sh", "install.ps1"]) {
      expect(answer(`/${script}`), script).toEqual({
        kind: "redirect",
        status: 307,
        location: `https://raw.githubusercontent.com/maxritter/qualitylayer/main/${script}`,
      });
    }
  });
});

describe("the backend's routes", () => {
  it("serves the pages that sell and manage a licence themselves", () => {
    for (const path of ["/pricing", "/billing", "/checkout/success"]) expect(answer(path), path).toEqual({ kind: "static" });
    expect(answer("/docs/app")).toEqual({ kind: "rewrite", to: "/docs/app" });
  });

  it("answers every route that released clients call, the dynamic ones too", () => {
    for (const path of ["/api/trial/start", "/api/licence/entitlement", "/api/team/pass", "/api/team/tasks/t-1", "/api/team/tasks/t-1/comments?after=0", "/api/billing", "/api/feedback", "/api/newsletter", "/api/share", "/api/workflow", "/api/app/latest"]) {
      expect(answer(path), path).toEqual({ kind: "function" });
    }
  });
});

describe("the App's pages and its update endpoint", () => {
  it("serves the updater's and the download page's addresses as the static files the release writes", () => {
    for (const path of ["/app/latest.json", "/app/downloads.json", "/app/releases.json"]) expect(answer(path), path).toEqual({ kind: "static" });
    expect(config.rewrites.some((rule) => rule.destination.startsWith("/api/"))).toBe(false);
  });
});

describe("the landing page's own headers", () => {
  const policy = () => {
    const rule = config.headers.find((h) => h.source === "/open/(.*)");
    return rule?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
  };

  it("lets the page make no request and open nothing but the App's own link in a frame", () => {
    expect(policy()).toContain("connect-src 'none'");
    expect(policy()).toContain("frame-src qualitylayer:");
    expect(policy()).toContain("default-src 'self'");
  });
});

describe("the pages with a person's purchase or token in them", () => {
  it.each(["/billing", "/checkout/success", "/notifications"])("%s stays out of search results and never names its address to another site", (path) => {
    const values = (key: string) => config.headers.filter((rule) => compile(rule.source).regex.test(path)).flatMap((rule) => rule.headers).filter((header) => header.key === key).map((header) => header.value);
    // Vercel sends the value of the last matching rule.
    expect(values("Referrer-Policy").at(-1)).toBe("no-referrer");
    expect(values("X-Robots-Tag")).toEqual(["noindex, nofollow"]);
  });
});

describe("where the functions run", () => {
  it("keeps private files out of the deployment", () => {
    const patterns = readFileSync(new URL("../../.vercelignore", import.meta.url), "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"));
    const ignoredPath = (path: string) => patterns.some((pattern) => matchesGlob(path, pattern.endsWith("/") ? `${pattern}**` : pattern));
    for (const privateFile of ["docs/site/.env.local", "docs/plans/a-task/01-discuss.md", "docs/artifacts/an-artifact.html", "VERIFY-REPORT.md"]) {
      expect(ignoredPath(privateFile), privateFile).toBe(true);
    }
  });
});

describe("who may call the API from a browser", () => {
  it("sets no CORS header for the whole API: each route answers for itself", () => {
    // A blanket `/api/(.*)` rule once sent `Access-Control-Allow-Origin: *` on every route, over the methods each one serves.
    const cors = config.headers.filter((rule) => rule.headers.some((header) => header.key.toLowerCase().startsWith("access-control-")));
    expect(cors).toEqual([]);
  });
});
