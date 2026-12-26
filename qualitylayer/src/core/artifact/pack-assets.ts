/** In-memory `localStorage` and `sessionStorage`: the sandboxed frame has none, and touching them throws. */
export const STORAGE_STAND_IN = `(function () {
  function memory() {
    var data = new Map();
    var api = {
      getItem: function (k) { k = String(k); return data.has(k) ? data.get(k) : null; },
      setItem: function (k, v) { data.set(String(k), String(v)); },
      removeItem: function (k) { data.delete(String(k)); },
      clear: function () { data.clear(); },
      key: function (i) { var keys = Array.from(data.keys()); return i >= 0 && i < keys.length ? keys[i] : null; }
    };
    return new Proxy(api, {
      get: function (t, p) {
        if (p === "length") return data.size;
        if (p in t) return t[p];
        return typeof p === "string" && data.has(p) ? data.get(p) : undefined;
      },
      set: function (t, p, v) { if (typeof p === "string") data.set(p, String(v)); return true; },
      deleteProperty: function (t, p) { if (typeof p === "string") data.delete(p); return true; },
      has: function (t, p) { return p in t || (typeof p === "string" && data.has(p)); },
      ownKeys: function () { return Array.from(data.keys()); },
      getOwnPropertyDescriptor: function (t, p) {
        return typeof p === "string" && data.has(p) ? { value: data.get(p), writable: true, enumerable: true, configurable: true } : undefined;
      }
    });
  }
  ["localStorage", "sessionStorage"].forEach(function (name) {
    try { Object.defineProperty(window, name, { value: memory(), configurable: true }); } catch (e) {}
  });
})();`
/** It as every page gets it, marked as ours: a page with nothing else in it has no script of its own. */
export const STORAGE_TAG = `<script data-ql>${STORAGE_STAND_IN}</script>`

/** A script's text made safe to put between `<script>` tags. */
export function scriptText(js: string): string {
  const closed = js.replace(/<\/(script)/gi, (_m, name: string) => `<\\/${name}`)
  // `<!--` before a later `<script` puts the parser in its double-escaped state, where the closing
  // tag no longer ends the script.
  return /<script/i.test(closed) ? closed.replace(/<!--/g, () => "<\\!--") : closed
}

export const styleText = (css: string): string =>
  css.replace(/<\/(style)/gi, (_m, name: string) => `<\\/${name}`)

export const MIME: Record<string, string> = {
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".eot": "application/vnd.ms-fontobject",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
}

export type Loader = "jsx" | "tsx" | "ts"
const transpilers = new Map<Loader, Bun.Transpiler>()
export function transpile(code: string, loader: Loader): string {
  let one = transpilers.get(loader)
  if (one === undefined) {
    one = new Bun.Transpiler({
      loader,
      deadCodeElimination: false,
      tsconfig: {
        compilerOptions: {
          jsx: "react",
          jsxFactory: "React.createElement",
          jsxFragmentFactory: "React.Fragment",
        },
      },
    })
    transpilers.set(loader, one)
  }
  return one.transformSync(code)
}

const ATTRS = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

/** The attributes of a tag's text, names lower-case. */
export function attrsOf(text: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const m of text.matchAll(ATTRS))
    if (!found.has((m[1] as string).toLowerCase()))
      found.set((m[1] as string).toLowerCase(), m[2] ?? m[3] ?? m[4] ?? "")
  return found
}

const attrPattern = (name: string) =>
  new RegExp(`(\\s${name})(\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'=<>\`]+))`, "i")

/** A tag's text with one attribute's value replaced. */
export function withAttr(tag: string, name: string, value: string): string {
  return tag.replace(
    attrPattern(name),
    (_m, lead: string) => `${lead}="${value.replaceAll('"', "&quot;")}"`,
  )
}

export const note = (text: string) => text.replace(/--+/g, "-").replace(/[<>]/g, "")

/** `await`-able `String.replace`: matches are handled one after another, in order. */
export async function replaceAsync(
  text: string,
  pattern: RegExp,
  make: (match: RegExpMatchArray) => Promise<string>,
): Promise<string> {
  let out = ""
  let last = 0
  for (const match of text.matchAll(pattern)) {
    const at = match.index as number
    out += text.slice(last, at) + (await make(match))
    last = at + match[0].length
  }
  return out + text.slice(last)
}

const ATTR_TEXT = `((?:"[^"]*"|'[^']*'|[^>"'])*)`
export const TAGS = new RegExp(
  `<!--[\\s\\S]*?-->|<script\\b${ATTR_TEXT}>([\\s\\S]*?)<\\/script\\s*>|<style\\b${ATTR_TEXT}>([\\s\\S]*?)<\\/style\\s*>|<(link|img|source|video|audio|track|input)\\b${ATTR_TEXT}>`,
  "gi",
)

const REACT_EXPORTS = [
  "Children",
  "Component",
  "Fragment",
  "Profiler",
  "PureComponent",
  "StrictMode",
  "Suspense",
  "cloneElement",
  "createContext",
  "createElement",
  "createRef",
  "forwardRef",
  "isValidElement",
  "lazy",
  "memo",
  "startTransition",
  "use",
  "useActionState",
  "useCallback",
  "useContext",
  "useDebugValue",
  "useDeferredValue",
  "useEffect",
  "useId",
  "useImperativeHandle",
  "useInsertionEffect",
  "useLayoutEffect",
  "useMemo",
  "useOptimistic",
  "useReducer",
  "useRef",
  "useState",
  "useSyncExternalStore",
  "useTransition",
  "version",
]
const DOM_EXPORTS = ["createPortal", "flushSync", "createRoot", "hydrateRoot", "version"]
const shim = (global: string, names: string[]) =>
  `const g = globalThis.${global};\nexport default g;\n${names.map((n) => `export const ${n} = g.${n};`).join("\n")}`

/** What a module's `import … from "react"` gets: the page's own globals, as the artifact's scripts have. */
export const SHIMS: Record<string, string> = {
  react: shim("React", REACT_EXPORTS),
  "react-dom": shim("ReactDOM", DOM_EXPORTS),
  "react-dom/client": shim("ReactDOM", DOM_EXPORTS),
}
