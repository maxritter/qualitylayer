import type { Plugin } from "vite";
import path from "node:path";

const COCKPIT_SOURCE = path.resolve(import.meta.dirname, "../../qualitylayer/src/ui");
const DEMO_PAGES = path.join(COCKPIT_SOURCE, "demo/pages");
/** The options of `import("./page.html", { with: { type: "text" } })`, which Bun needs. */
const TEXT_ATTRIBUTE = /,\s*\{\s*with:\s*\{\s*type:\s*"text"\s*,?\s*\}\s*,?\s*\}/g;
const GUIDE_DIALOG = "\0qualitylayer-guide-dialog";
const DIALOG_SOURCE = path.join(COCKPIT_SOURCE, "components/ui/dialog.tsx");

// Only the website guide shares interaction with its illustrative App dialogs.
const guideDialog = `
import { createElement } from "react";
import { Dialog as ProductionDialog } from "@base-ui/react/dialog";
const guided = () => typeof window !== "undefined"
  && (window.location.pathname === "/app-demo" || window.location.pathname === "/app-demo/")
  && new URLSearchParams(window.location.search).has("guide");
function Root(props) {
  return createElement(ProductionDialog.Root, guided()
    ? { ...props, modal: false, disablePointerDismissal: true }
    : props);
}
function Popup(props) {
  if (!guided()) return createElement(ProductionDialog.Popup, props);
  const { onKeyDown, ...rest } = props;
  return createElement(ProductionDialog.Popup, {
    ...rest,
    onKeyDown(event) {
      if (event.key !== "Tab") onKeyDown?.(event);
    },
  });
}
export const Dialog = { ...ProductionDialog, Root, Popup };
`;

export const COCKPIT_DEDUPE = ["react", "react-dom", "cn", "lucide-react", "radix-ui", "@base-ui/react", "class-variance-authority", "clsx", "tailwind-merge", "dompurify", "css-tree", "parse5", "marked", "mermaid", "sonner", "tailwindcss", "tw-animate-css", "shadcn", "@pierre/diffs", "@tanstack/react-virtual"];

/** The file the build gives the App's globals.css (vite.config.ts). */
export const APP_GLOBALS = "app-globals";

/**
 * The App's globals.css first, as main.tsx imports it: it names the cascade layers. The build lists it after
 * the shared chunks' stylesheets, whose `@layer components` then ranked below Tailwind's reset, and every
 * card and button of the deployed demo lost its padding and border.
 */
export function globalsFirst(html: string): string {
  const links: string[] = html.match(/[ \t]*<link rel="stylesheet"[^>]*>\n?/g) ?? [];
  const first = links[0];
  const globals = links.find((link) => link.includes(`/${APP_GLOBALS}-`));
  if (first === undefined || globals === undefined) throw new Error("The demo page does not load the App's globals.css");
  return globals === first ? html : html.replace(globals, "").replace(first, globals + first);
}

const isGuideDialog = (source: string, from: string | undefined) =>
  source === "@base-ui/react/dialog" && from !== undefined && path.normalize(from) === DIALOG_SOURCE;

const isDemoPage = (source: string, from: string | undefined) =>
  from !== undefined && source.endsWith(".html") && path.dirname(path.normalize(from)) === DEMO_PAGES;

/** The source folder `@/` stands for in this importer: the App's own for its files, else the website's. */
function aliasBase(importer: string | undefined): string {
  // Vite names importers with forward slashes; on Windows the folder is spelled with backslashes.
  const inCockpit = importer !== undefined && path.normalize(importer).startsWith(COCKPIT_SOURCE);
  return inCockpit ? COCKPIT_SOURCE : path.resolve(import.meta.dirname, "src");
}

/** Both browser builds and prerendering resolve each app's shadcn imports from its own source. */
export default function cockpitDemo(): Plugin {
  return {
    name: "qualitylayer-cockpit-demo",
    enforce: "pre",
    async resolveId(source, importer) {
      const from = importer?.split("?")[0];
      if (isGuideDialog(source, from)) return GUIDE_DIALOG;
      if (source === "/qualitylayer-cockpit-demo.tsx") return path.join(COCKPIT_SOURCE, "demo/main.tsx");
      // The demo's drawn pages are imported as text (`with { type: "text" }`), which Vite spells `?raw`.
      if (isDemoPage(source, from)) return `${path.join(DEMO_PAGES, source)}?raw`;
      if (!source.startsWith("@/")) return null;
      return this.resolve(path.join(aliasBase(importer), source.slice(2)), importer, { skipSelf: true });
    },
    load(id) {
      if (id === GUIDE_DIALOG) return guideDialog;
    },
    // Each page is loaded when a stop shows it. `?raw` makes it a script already: left in the import, the
    // attribute would have the browser read that script itself as the text.
    transform(code, id) {
      if (path.dirname(path.normalize(id.split("?")[0])) !== DEMO_PAGES || !id.includes("index.ts")) return;
      return { code: code.replace(TEXT_ATTRIBUTE, ""), map: null };
    },
    transformIndexHtml: {
      order: "post",
      handler: (html, { bundle, path: page }) => (bundle && page.startsWith("/app-demo/") ? globalsFirst(html) : html),
    },
  };
}
