import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import sitemapPlugin from "./vite-plugin-sitemap.ts";
import prerenderPlugin from "./vite-plugin-prerender.ts";
import cockpitDemo, { APP_GLOBALS, COCKPIT_DEDUPE } from "./vite-plugin-cockpit.ts";

const DOCUSAURUS_DEV_URL = "http://localhost:3000";
function docusaurusRedirect(): Plugin {
  return {
    name: "docusaurus-redirect",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith("/docs") || req.url?.startsWith("/blog")) {
          res.writeHead(302, { Location: `${DOCUSAURUS_DEV_URL}${req.url}` });
          res.end();
          return;
        }
        next();
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    fs: { allow: [import.meta.dirname, path.resolve(import.meta.dirname, "../../qualitylayer/src"), path.resolve(import.meta.dirname, "../../qualitylayer/node_modules")] },
    // The release list is a static file the release writes; in development it comes from the live site, so the cards download directly.
    proxy: {
      "/app/downloads.json": { target: "https://qualitylayer.dev", changeOrigin: true },
      // scripts/test-billing.mjs: the real billing route against a made-up Polar.
      ...(process.env.QUALITYLAYER_BILLING_DEV_PROXY ? {
        "/api/billing": { target: process.env.QUALITYLAYER_BILLING_DEV_PROXY },
        "/__billing-fixture__": { target: process.env.QUALITYLAYER_BILLING_DEV_PROXY },
      } : {}),
    },
  },
  plugins: [
    cockpitDemo(),
    react(),
    tailwindcss(),
    mode === "development" && docusaurusRedirect(),
    sitemapPlugin(),
    prerenderPlugin(),
  ].filter(Boolean),
  // In development the libraries are gathered before the first page opens. The App's demo cannot be read for
  // that (its pages are text imports), and one failed read left all of them to be found while someone
  // clicks, with a reload each time.
  optimizeDeps: { entries: ["index.html"] },
  resolve: {
    // The lifecycle names its routes and optional steps from the product's own tables.
    alias: { "@ql": path.resolve(import.meta.dirname, "../../qualitylayer/src") },
    dedupe: [...COCKPIT_DEDUPE],
  },
  build: {
    manifest: true,
    target: "es2020",
    cssMinify: true,
    chunkSizeWarningLimit: 800,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: { website: path.resolve(import.meta.dirname, "index.html"), app: path.resolve(import.meta.dirname, "app-demo/index.html") },
      // In a file of its own, so vite-plugin-cockpit.ts can load it before the App's other stylesheets.
      output: { codeSplitting: { groups: [{ name: APP_GLOBALS, test: /[\\/]qualitylayer[\\/]src[\\/]ui[\\/]globals\.css$/ }] } },
    },
  },
}));
