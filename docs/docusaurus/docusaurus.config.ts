import { themes as prismThemes } from "prism-react-renderer";
import type { Config } from "@docusaurus/types";
import type * as Preset from "@docusaurus/preset-classic";
import { docsSourceUrl } from "./source-links";
import path from "node:path";

/** Prism's GitHub colours, darkened to read at 4.5:1 on the code background. */
const READABLE: Record<string, string> = { "#999988": "#686d63", "#e3116c": "#b80f57", "#36acaa": "#0d7472", "#00a4db": "#0b62a8", "#d73a49": "#b3263a" };
const lightCode: typeof prismThemes.github = {
  ...prismThemes.github,
  styles: prismThemes.github.styles.map(({ types, style, ...rest }) => ({ ...rest, types, style: { ...style, ...(style.color ? { color: READABLE[style.color] ?? style.color } : {}) } })),
};

const config: Config = {
  title: "QualityLayer",
  tagline: "Guides and reference for QualityLayer: a source-available software factory as code, with you in the loop",
  favicon: "img/favicon.png",

  url: "https://qualitylayer.dev",
  baseUrl: "/",
  // Match Vercel's `trailingSlash: false` so canonicals point to the actually-served URL.
  // Without this, Docusaurus emits canonical=/docs/X/ but Vercel 308-redirects to /docs/X.
  // Google sees the conflict and declines to index the entry point.
  trailingSlash: false,

  organizationName: "maxritter",
  projectName: "qualitylayer",

  onBrokenLinks: "throw",

  markdown: {
    format: "md",
    hooks: {
      onBrokenMarkdownLinks: "throw",
    },
  },

  i18n: {
    defaultLocale: "en",
    locales: ["en"],
  },

  themes: ["@easyops-cn/docusaurus-search-local"],
  plugins: [() => ({
    name: "qualitylayer-release-markdown",
    configureWebpack: () => ({ resolve: { alias: { marked: path.resolve(__dirname, "../site/node_modules/marked/lib/marked.esm.js") } } }),
  })],

  presets: [
    [
      "classic",
      {
        docs: {
          routeBasePath: "docs",
          sidebarPath: "./sidebars.ts",
          editUrl: ({ docPath }) => docsSourceUrl(docPath),
        },
        blog: {
          routeBasePath: "blog",
          path: "./blog",
          blogTitle: "QualityLayer Blog",
          blogDescription: "What is new in QualityLayer, and why I build it the way I do.",
          blogSidebarCount: 0,
          postsPerPage: 12,
          showReadingTime: true,
          // Imports and pictures are not reading.
          readingTime: ({ content, locale, defaultReadingTime }) =>
            defaultReadingTime({ locale, content: content.replace(/^import .*$/gm, "").replace(/^<[A-Z][\s\S]*?\/>$/gm, "") }),
          feedOptions: {
            type: ["rss", "atom"],
            title: "QualityLayer Blog",
            description: "What is new in QualityLayer, and why it is built the way it is.",
            copyright: `Copyright © ${new Date().getFullYear()} QualityLayer.`,
          },
        },
        theme: {
          customCss: "./src/css/custom.css",
        },
        sitemap: {
          changefreq: "weekly",
          priority: 0.7,
          ignorePatterns: ["/tags/**"],
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    image: "https://qualitylayer.dev/og.png",
    metadata: [
      {
        name: "keywords",
        content:
          "QualityLayer, software factory, ai software factory, software factory as code, source-available, human in the loop, coding agents, SDLC, shift left, planning, QualityLayer App, Claude Code, Codex, independent review",
      },
      { property: "og:image:alt", content: "QualityLayer, quality by design: software factories as code, with you in the loop. Three steps: Plan, Implement, Verify. You approve the Plan and finished work; agents build, test and check." },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:site", content: "@maxritter" },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "QualityLayer" },
    ],
    colorMode: {
      defaultMode: "light",
      disableSwitch: false,
      respectPrefersColorScheme: true,
    },
    navbar: {
      title: "QualityLayer",
      logo: {
        alt: "QualityLayer",
        src: "img/qualitylayer-mark.svg",
        srcDark: "img/qualitylayer-mark-dark.svg",
        href: "/docs/",
      },
      items: [
        {
          type: "docSidebar",
          sidebarId: "docsSidebar",
          position: "left",
          label: "Docs",
        },
        {
          to: "/blog",
          label: "Blog",
          position: "left",
        },
        {
          to: "/docs/changelog",
          label: "Changelog",
          position: "left",
        },
        {
          href: "https://qualitylayer.dev",
          label: "Home",
          position: "right",
        },
        {
          href: "https://github.com/maxritter/qualitylayer",
          label: "GitHub",
          position: "right",
        },
      ],
    },
    footer: {
      style: "dark",
      links: [
        {
          title: "Docs",
          items: [
            { label: "Install", to: "/docs/install" },
            { label: "Workflow", to: "/docs#the-three-steps" },
            { label: "Command reference", to: "/docs/reference/commands" },
            { label: "Changelog", to: "/docs/changelog" },
            { label: "Blog", to: "/blog" },
          ],
        },
        {
          title: "Community",
          items: [
            {
              label: "GitHub",
              href: "https://github.com/maxritter/qualitylayer",
            },
          ],
        },
        {
          title: "More",
          items: [
            { label: "Home", href: "https://qualitylayer.dev" },
            { label: "Download", href: "https://qualitylayer.dev/download" },
            { label: "Compare", href: "https://qualitylayer.dev/compare" },
            { label: "Spec-driven development tools", href: "https://qualitylayer.dev/best-spec-driven-development-tools" },
          ],
        },
        {
          title: "Legal",
          items: [
            { label: "Imprint", href: "https://qualitylayer.dev/imprint" },
            { label: "Privacy", href: "https://qualitylayer.dev/privacy" },
            { label: "Terms", href: "https://qualitylayer.dev/terms" },
          ],
        },
      ],
      copyright: `Copyright ${new Date().getFullYear()} QualityLayer.`,
    },
    prism: {
      theme: lightCode,
      darkTheme: prismThemes.vsDark,
      additionalLanguages: ["bash", "json", "python", "toml"],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
