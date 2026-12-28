// Which files may travel with a page, by name. The rule is the same when they are sent and when they are
// opened. A build tool or an agent that works in the project takes some files for its own by their name
// alone, so no page of someone else's may bring one, even where the page loads it. A test runner looks
// for words in names: a file with one travels under another name.

import { basename, extname } from "node:path"
import { LASTING_CONFIG, plainRel } from "../artifact/format.ts"

const kinds = (words: string) => new Set(words.split(" "))
const PAGES = kinds(".html .htm")
const SCRIPTS = kinds(".js .mjs .cjs .jsx .ts .tsx")
/** They travel for their kind: nothing runs them and no tool looks for one. */
const MEDIA = kinds(
  ".svg .png .jpg .jpeg .gif .webp .avif .ico .bmp .woff .woff2 .ttf .otf .mp4 .webm .mp3 .wav",
)

const kindOf = (path: string): string => extname(path).toLowerCase()
export const isPage = (path: string): boolean => PAGES.has(kindOf(path))
export const isScript = (path: string): boolean => SCRIPTS.has(kindOf(path))
export const isStyle = (path: string): boolean => kindOf(path) === ".css"
export const isMedia = (path: string): boolean => MEDIA.has(kindOf(path))
const isData = (path: string): boolean => kindOf(path) === ".json"

export const isTextFile = (path: string): boolean =>
  [".md", ".svg"].includes(kindOf(path)) || (!isMedia(path) && travels(path))
const travels = (path: string): boolean =>
  [isPage, isScript, isStyle, isMedia, isData].some((is) => is(path))

/**
 * Words by which a test runner finds its files, in a folder's name or a file's: `test/a.js`,
 * `a.spec.ts`, `__tests__`. They count wherever they stand and however they are written, so `latest.js`
 * loses its name too: no rule about where a word begins has held against somebody who wants it to fail.
 * The short ones stand in many honest words, and count between marks alone.
 */
const TEST_WORD =
  /test|spec|e2e|cypress|playwright|bench|jest|mocks|stories|(?<![a-z0-9])(?:cy|mock|story)(?![a-z0-9])/gi
/** What stands in the place of one. No tool looks for it. */
const NEUTRAL = "part"

/** One name of a path without any word a test runner looks for: `cards.test.js` as `cards.part.js`. */
export function neutralName(name: string): string {
  const next = name.replace(TEST_WORD, NEUTRAL)
  // What stands in for one word can make another with the letters behind it: `testest`, `partest`.
  return next === name ? name : neutralName(next)
}

/** A name in small letters: `Cards.jsx` as `cards.jsx`. A tool that goes by capitals finds none. */
const inSmall = (path: string): string => {
  const at = path.lastIndexOf("/") + 1
  return path.slice(0, at) + path.slice(at).toLowerCase()
}

/** Names a tool reads its settings from: `vite.config.js`, `karma.conf.js`, `.eslintrc`, `jest.setup.ts`. */
const SETTINGS =
  /\.(?:config|conf|setup|workspace|preset|plugin)(?:\.|$)|rc$|^setup(?:tests|proxy)$/
/** Data a tool reads for its name alone, whatever stands behind it: `project.json`, `crush.local.json`. */
const TOOL_DATA =
  /^(?:package|npm|pnpm|yarn|bun|deno|jsr|composer|bower|lerna|rush|nx|turbo|project|workspace|angular|nest|ng|vercel|now|netlify|wrangler|firebase|amplify|cdk|serverless|renovate|dependabot|devcontainer|launch|tasks|extensions|settings|permissions|plugins?|hooks|marketplace|gemini|claude|codex|cursor|crush|opencode|amp|kilo|qwen|copilot|agents?|skills?|mcp|tsconfig|jsconfig|biome|eslint|oxlint|prettier|stylelint|typedoc|cspell|jest|cypress|nodemon|babel|swc|appsettings|global|vcpkg|components)(?:[._-]|$)/
/** Scripts one runs the same way: `gulpfile.js`, `jest-setup.js`. */
const TOOL_SCRIPT =
  /^(?:gruntfile|gulpfile|jakefile|makefile|jest|vitest|vite|karma|mocha|jasmine|ava|cypress|playwright|webpack|rollup|eslint|prettier|stylelint|postcss|tailwind|babel)(?:[._-]|$)/

/** Folders of a tool. Those that begin with a dot never travel anyway. */
const TOOL_FOLDERS = new Set(["node_modules", "bower_components"])

/** Whether a tool that works in the project would take this file for its own. */
export function isToolFile(path: string): boolean {
  const folders = path.toLowerCase().split("/").slice(0, -1)
  const ours = path.toLowerCase() === LASTING_CONFIG
  if (ours || folders.some((folder) => TOOL_FOLDERS.has(folder))) return true
  const name = basename(path, extname(path)).toLowerCase()
  if (isData(path)) return SETTINGS.test(name) || TOOL_DATA.test(name)
  return isScript(path) && (SETTINGS.test(name) || TOOL_SCRIPT.test(name))
}

/** Windows opens these as devices, whatever comes after the dot. */
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i
const FORBIDDEN = '<>:"|?*'
/** A Mac may drop these from a name: with one in it, `CLAUDE.md` or `.claude` reads as another. */
const UNSEEN = /\p{Cf}/u

function plainPart(part: string): boolean {
  if (part.length > 120 || DEVICE.test(part) || /[. ]$/.test(part) || UNSEEN.test(part))
    return false
  return ![...part].some(
    (char) => FORBIDDEN.includes(char) || char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
  )
}

const DEPTH_MAX = 12

/** A relative path every system stores as it is written, or keeps hidden: it leads nowhere else. */
export function safeName(path: string): boolean {
  const parts = path.split("/")
  if (path.length > 300 || path.includes("\\") || parts.length > DEPTH_MAX) return false
  return parts.every((part) => part !== "" && part !== "." && part !== ".." && plainPart(part))
}

const mayTravel = (path: string): boolean =>
  safeName(path) && plainRel(path) && travels(path) && !isToolFile(path)

/** `Größe 1.png` as `Grosse-1.png`. A letter with two spellings is read as the one a Mac reads. */
const plainLetters = (part: string): string =>
  part
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replaceAll("ß", "ss")
    .replace(/[^A-Za-z0-9._-]+/g, "-")

/**
 * The name a file travels under, in plain letters and without a word a test runner looks for, scripts
 * and data in small letters; null for one that stays. A name another alphabet hides a tool's name in is read as that name first.
 */
export function travelName(path: string): string | null {
  if (!mayTravel(path)) return null
  const plain = path.split("/").map(plainLetters).join("/")
  if (!mayTravel(plain)) return null
  const named = plain.split("/").map(neutralName).join("/")
  const name = isScript(named) || isData(named) ? inSmall(named) : named
  return mayTravel(name) ? name : null
}

/** Files an agent reads as its instructions; until version 16 a page could bring one. */
const INSTRUCTIONS =
  /^(?:claude|agents?|gemini|codex|copilot-instructions|cursor|windsurf|cline|grok|qwen|warp|crush|conventions|rules|skill|memory|instructions)(?:[._-][\w.-]*)?\.mdc?$/i
export const isInstructions = (path: string): boolean => INSTRUCTIONS.test(basename(path))

/** Two names a Mac or Windows would store as one file have the same key. */
export const pathKey = (path: string): string => path.normalize("NFC").toLowerCase()

/**
 * What a design is stored as. A page beside it is a copy drawn from these. A screen may be called
 * `settings` or `project`: what is in the file says whether it is one.
 */
export const DESIGN_FILE =
  /^(?:(?:design|tokens|fixtures)\.json|(?:components|flows|screens)\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.json)$/
