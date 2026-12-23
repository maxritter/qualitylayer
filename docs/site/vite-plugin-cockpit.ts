import type { Plugin } from "vite";
import path from "node:path";

const COCKPIT_SOURCE = path.resolve(import.meta.dirname, "../../qualitylayer/src/ui");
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

/** Both browser builds and prerendering resolve each app's shadcn imports from its own source. */
export default function cockpitDemo(): Plugin {
  return {
    name: "qualitylayer-cockpit-demo",
    enforce: "pre",
    async resolveId(source, importer) {
      const from = importer?.split("?")[0];
      if (source === "@base-ui/react/dialog" && from !== undefined && path.normalize(from) === DIALOG_SOURCE)
        return GUIDE_DIALOG;
      if (source === "/qualitylayer-cockpit-demo.tsx") return path.join(COCKPIT_SOURCE, "demo/main.tsx");
      if (!source.startsWith("@/")) return null;
      // Vite names importers with forward slashes; on Windows the folder is spelled with backslashes.
      const base = importer !== undefined && path.normalize(importer).startsWith(COCKPIT_SOURCE) ? COCKPIT_SOURCE : path.resolve(import.meta.dirname, "src");
      return this.resolve(path.join(base, source.slice(2)), importer, { skipSelf: true });
    },
    load(id) {
      if (id === GUIDE_DIALOG) return guideDialog;
    },
    transformIndexHtml: {
      order: "post",
      handler: (html, { bundle, path: page }) => (bundle && page.startsWith("/app-demo/") ? globalsFirst(html) : html),
    },
  };
}
