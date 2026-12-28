// Builds the Website model into current/ (ignored by git): the docs pages first, then the website itself.
//   bun run site:model   (from qualitylayer/)
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, extname, join, relative, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, "../../../..")
const site = join(repo, "docs/site")
const current = join(here, "current")
const slash = path => path.split("\\").join("/")
async function walk(dir) {
  const paths = []
  for (const item of await readdir(dir, { withFileTypes: true })) {
    if (item.name === ".DS_Store") continue
    const path = join(dir, item.name)
    if (item.isDirectory()) paths.push(...await walk(path))
    else if (item.isFile()) paths.push(path)
    else throw new Error(`Source export refuses non-regular entry ${path}`)
  }
  return paths.sort()
}
async function generate() {
  await import("./docs/render.mjs")
  const requireSite = createRequire(join(site, "package.json"))
  const dependency = async name => import(pathToFileURL(requireSite.resolve(name)).href)
  const [{ build }, { default: react }, { default: tailwind }, parse5] = await Promise.all([
    dependency("vite"), dependency("@vitejs/plugin-react-swc"), dependency("@tailwindcss/vite"),
    dependency("parse5"),
  ])
  const mime = { ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }
  const assets = {}
  for (const file of (await walk(join(site, "public"))).filter(path => extname(path) in mime))
    assets[`/${slash(relative(join(site, "public"), file))}`] = `data:${mime[extname(file)]};base64,${(await readFile(file)).toString("base64")}`
  const result = await build({
    configFile: false, envDir: false, root: site, publicDir: false, logLevel: "warn",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [
      { name: "website-source-export-aliases", enforce: "pre", async resolveId(source, importer) {
        if (!source.startsWith("@/")) return null
        const app = join(repo, "qualitylayer/src/ui")
        const base = importer?.startsWith(app) ? app : join(site, "src")
        return this.resolve(join(base, source.slice(2)), importer, { skipSelf: true })
      } },
      { name: "website-source-export-assets", enforce: "pre", transform(code, id) {
        if (!id.startsWith(join(site, "src"))) return null
        if (id.endsWith(".css")) return code.replace(/url\(\s*["']?(\/(?:fonts|brand|icons)\/[^\s"')]+)["']?\s*\)/g, (all, path) => {
          if (!assets[path]) throw new Error(`Missing source asset ${path}`)
          return `url("${assets[path]}")`
        })
        if (/\.[jt]sx?$/.test(id)) return code.replace(/`(\/(?:product|hero|inside|img)\/[^`]+)`/g, (_all, path) => `globalThis.__qlWebsiteAssets[\`${path}\`]`)
        return null
      } },
      react(), tailwind(),
    ],
    resolve: {
      alias: [{ find: /^@ql\//, replacement: `${join(repo, "qualitylayer/src")}/` }],
      dedupe: ["react", "react-dom", "react-router-dom", "react-helmet-async", "radix-ui", "lucide-react"],
    },
    build: {
      write: false, target: "es2020", minify: true, cssCodeSplit: false, sourcemap: false,
      lib: { entry: join(here, "source-entry.tsx"), name: "QualityLayerWebsite", formats: ["iife"], fileName: () => "website.js" },
      rollupOptions: { output: { inlineDynamicImports: true, assetFileNames: "[name][extname]" } },
    },
  })
  const outputs = Array.isArray(result) ? result.flatMap(value => value.output) : result.output
  await rm(current, { recursive: true, force: true })
  await mkdir(current)
  for (const file of outputs) {
    const raw = file.type === "chunk" ? file.code : file.source
    const bytes = file.fileName.endsWith(".css") ? String(raw).replace(/(\d*\.?\d+)(?:s|d)?vh\b/g, (_all, number) => `calc(var(--source-preview-height)*${Number(number) / 100})`) : raw
    if (Buffer.byteLength(bytes) > 2 * 1024 * 1024) throw new Error(`Export exceeds the viewer file cap: ${file.fileName}`)
    await writeFile(join(current, file.fileName), bytes)
  }
  let group = {}, groupBytes = 0, index = 0
  const maps = []
  async function flush() {
    if (!Object.keys(group).length) return
    const name = `assets-${index++}.js`
    await writeFile(join(current, name), `Object.assign(globalThis.__qlWebsiteAssets ||= {}, ${JSON.stringify(group)});\n`)
    maps.push(name); group = {}; groupBytes = 0
  }
  for (const [path, value] of Object.entries(assets)) {
    if (groupBytes + value.length > 1300000) await flush()
    group[path] = value; groupBytes += value.length
  }
  await flush()
  const css = outputs.filter(file => file.fileName.endsWith(".css")).map(file => `<link rel="stylesheet" href="${file.fileName}">`).join("")
  const pages = [["index", "/", "Website"], ["download", "/download", "Download"],
    ["pricing", "/pricing", "Pricing"],
    ["billing", "/billing", "Billing · bought once"],
    ["billing-business", "/billing?example=business", "Billing · Business"],
    ["checkout-success", "/checkout/success?checkout_id=example", "After the purchase"]]
  pages.push(["compare", "/compare", "Compare QualityLayer"],
    ["compare-humanlayer", "/compare/humanlayer", "QualityLayer vs HumanLayer"],
    ["compare-spec-kit", "/compare/spec-kit", "QualityLayer vs GitHub Spec Kit"],
    ["compare-openspec", "/compare/openspec", "QualityLayer vs OpenSpec"],
    ["compare-kiro", "/compare/kiro", "QualityLayer vs Kiro"],
    ["compare-superpowers", "/compare/superpowers", "QualityLayer vs Superpowers"],
    ["compare-bmad-method", "/compare/bmad-method", "QualityLayer vs BMAD Method"],
    ["compare-gsd", "/compare/gsd", "QualityLayer vs GSD"],
    ["compare-traycer", "/compare/traycer", "QualityLayer vs Traycer"],
    ["compare-compound-engineering", "/compare/compound-engineering", "QualityLayer vs Compound Engineering"],
    ["compare-claude-code-plan-mode", "/compare/claude-code-plan-mode", "QualityLayer vs Claude Code plan mode"],
    ["compare-cursor-plan-mode", "/compare/cursor-plan-mode", "QualityLayer vs Cursor plan mode"],
    ["spec-driven-tools", "/best-spec-driven-development-tools", "Spec-driven development tools"],
    ["deep-dive", "/inside", "Deep dive video"],
    ["privacy", "/privacy", "Privacy policy"],
    ["terms", "/terms", "Terms of service"],
    ["imprint", "/imprint", "Imprint"])
  for (const [name, route, title] of pages) await writeFile(join(current, `${name}.html`), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="Current website source, exported locally. Release and billing data are illustrative."><meta name="ql:ready-selector" content="${route === "/" ? "#hero-h" : route === "/download" ? "#dl-h" : "#root main h1"}"><title>${title} · QualityLayer</title>${css}
<style>:root{--source-preview-height:900px}#root{height:var(--source-preview-height);overflow:auto;position:relative}.source-preview{font:13px system-ui;padding:10px 16px;border-bottom:1px solid currentColor;background:var(--ql-bg,#fff);color:var(--ql-text,#222);position:relative;z-index:100}.source-preview label{margin-left:12px}#preview-destination{max-width:36rem;padding:24px}#preview-destination::backdrop{background:#0008}</style></head>
<body data-route="${route}"><aside class="source-preview">Local source preview. Downloads and accounts are examples; external services stay offline. <a href="docs--intro.html" data-ql-model-page>Documentation guides</a><label>State <select id="preview-scenario"><option value="ready">Ready</option><option value="loading">Loading</option><option value="error">Service error</option></select></label></aside><div id="root"><h1>${title}</h1><p>Loading the current website components.</p><noscript>This interactive source export needs JavaScript.</noscript></div><dialog id="preview-destination"><h2>External destination</h2><p></p><form method="dialog"><button>Close</button></form></dialog>${maps.map(file => `<script src="${file}"></script>`).join("")}<script src="website.js"></script></body></html>\n`)
  for (const authored of ["natural-language.html"])
    await cp(join(here, authored), join(current, authored), { recursive: true })
  const entry = await readFile(join(site, "index.html"), "utf8")
  const fallback = /<noscript>([\s\S]*?)<\/noscript>/.exec(entry)?.[1]
  if (fallback === undefined) throw new Error("Website entry has no no-script fallback")
  const fallbackAssets = new Map()
  await mkdir(join(current, "noscript-assets"), { recursive: true })
  for (const match of fallback.matchAll(/\b(?:src|srcset)="([^"]+)"/g)) {
    const value = match[1]
    if (!assets[value] || fallbackAssets.has(value)) continue
    const local = `noscript-assets/${value.split("/").at(-1)}`
    await writeFile(join(current, local), await readFile(join(site, "public", value.replace(/^\//, ""))))
    fallbackAssets.set(value, local)
  }
  const localFallback = fallback.replace(/\b(src|srcset)="([^"]+)"/g, (attribute, name, value) =>
    fallbackAssets.has(value) ? `${name}="${fallbackAssets.get(value)}"` : attribute)
  await writeFile(join(current, "noscript.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Website without JavaScript</title><meta name="description" content="Literal no-script fallback from the website entry; existing illustrations are embedded unchanged."></head><body id="noscript-copy" data-screen-label="Website without JavaScript">${localFallback}</body></html>\n`)
  await integrateDocumentation(parse5)
  console.log(`Built the Website model: ${(await walk(current)).length} files in current/.`)
}

async function integrateDocumentation(parse5) {
  const folder = join(here, "docs/built")
  const inputs = await walk(folder)
  const documents = inputs.filter(path => dirname(path) === folder && path.endsWith(".html"))
  const names = new Map(documents.map(path => [relative(folder, path), `docs--${relative(folder, path)}`]))
  const dependencies = new Set(inputs.map(path => slash(relative(folder, path))).filter(name => name.startsWith("assets/") || /\.(?:css|js)$/.test(name)))
  const parsed = new Map()
  for (const input of documents) {
    const ids = new Set(), links = []
    const visit = node => {
      for (const attr of node.attrs || []) {
        if (attr.name === "id") ids.add(attr.value)
        if (attr.name === "href" || attr.name === "src") links.push(attr.value)
      }
      for (const child of node.childNodes || []) visit(child)
    }
    visit(parse5.parse(await readFile(input, "utf8")))
    parsed.set(relative(folder, input), { ids, links })
  }
  for (const [name, document] of parsed) for (const value of document.links) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(value)) continue
    const link = new URL(value, `https://documentation.invalid/${name}`)
    const target = parsed.get(decodeURIComponent(link.pathname.slice(1)))
    if (target && link.hash && !target.ids.has(decodeURIComponent(link.hash.slice(1))))
      throw new Error(`Documentation model has an unresolved local fragment: ${name} → ${value}`)
  }
  const destination = value => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(value)) return value
    const split = value.search(/[?#]/)
    const name = split < 0 ? value : value.slice(0, split)
    const tail = split < 0 ? "" : value.slice(split)
    if (names.has(name)) return `${names.get(name)}${tail}`
    if (dependencies.has(name)) return `documentation/${value}`
    throw new Error(`Documentation model has an unresolved local destination: ${value}`)
  }
  for (const input of inputs) {
    const name = slash(relative(folder, input))
    if (name.startsWith("assets/") || /\.(?:css|js)$/.test(name)) {
      const output = join(current, "documentation", name)
      await mkdir(dirname(output), { recursive: true })
      await writeFile(output, await readFile(input))
    }
  }
  const navigation = '<nav aria-label="Website model" style="font:inherit;padding:10px 16px;border-bottom:1px solid var(--ql-border,#e6e6e6)">Model pages: <a href="index.html">Website</a> · <a href="docs--intro.html">Documentation guides</a></nav>'
  for (const input of documents) {
    const name = relative(folder, input)
    const source = await readFile(input, "utf8")
    const local = source
      .replace(/\b(href|src)="([^"]+)"/g, (_attribute, key, value) => `${key}="${destination(value)}"`)
      .replace(/\bsrcset="([^"]+)"/g, (attribute, value) => /^data:/i.test(value) ? attribute : `srcset="${value.split(",").map(item => {
        const [path, descriptor] = item.trim().split(/\s+/, 2)
        return `${destination(path)}${descriptor ? ` ${descriptor}` : ""}`
      }).join(", ")}"`)
      .replace(/(<body\b[^>]*>)/i, `$1${navigation}`)
    await writeFile(join(current, names.get(name)), local)
  }
}

await generate()
