import { SITE_URL } from "./address.js";

/** Facts the whole site shares. Change them here, nowhere else; the two the backend shares are in address.ts. */
export { CONTACT_EMAIL, SITE_URL } from "./address.js";

/** Served from the site (a redirect to the installer in the repository). */
export const INSTALL_COMMAND = `curl -fsSL ${SITE_URL}/install.sh | bash`;
/** The same for Windows, in PowerShell. */
export const INSTALL_COMMAND_WINDOWS = `irm ${SITE_URL}/install.ps1 | iex`;

export const GITHUB_URL = "https://github.com/maxritter/qualitylayer";
/** The documentation, served by Docusaurus under the site's own domain. */
export const DOCS_URL = "/docs/";
export const BLOG_URL = "/blog";
/** The announcement the hero, the App and the README point to. */
export const STORY_URL = `${BLOG_URL}/software-factories-as-code`;
export const RELEASES_URL = `${GITHUB_URL}/releases`;
/** QualityLayer is source-available; only factory/ is open source (Apache-2.0). Never call QualityLayer itself open source. */
export const LICENSE_URL = `${GITHUB_URL}/blob/main/LICENSE`;
/** The building blocks anyone may use, with QualityLayer or without it. */
export const FACTORY_URL = `${GITHUB_URL}/tree/main/factory`;
export const FACTORY_LICENSE_URL = `${GITHUB_URL}/blob/main/factory/LICENSE`;
export const CHANGELOG_URL = "/docs/changelog";
export const AUTHOR_URL = "https://maxritter.net";
export const AUTHOR_NAME = "Max Ritter";

/** The hero's first line ends on the agents; on the page it names them one after another. */
export const LEDE_LEAD = "Plan, implement and verify software with";
export const LEDE_AGENTS = "your favorite coding agents";
export const LEDE_REST = "Start with the Standard factory, or define your own stages and checks in YAML.";
export const DESCRIPTION = `${LEDE_LEAD} ${LEDE_AGENTS}. ${LEDE_REST}`;
/** The line under the name wherever the product is introduced: the hero, page titles, the README and the CLI. */
export const SLOGAN = "Software factories as code, with you in the loop";
/** The brand line, shown with the mark above the slogan (Max, 2026-10-19). Kept out of titles and keywords: alone it does not say what the product is. */
export const BRAND_LINE = "Quality by design";
/** The sentence shown when the site is shared or listed in search; also rendered at build time. */
export const SHARE_DESCRIPTION = "Plan, implement and verify software with Claude Code, Codex and other coding agents. Source-available, with open-source factories.";
/** The long video beside the short film: the hero's second watch action. Facts about it live in deep-dive.ts. */
export const DEEP_DIVE = { label: "Deep dive", title: "Inside QualityLayer", href: "/inside" };
/** One engineer's words about QualityLayer, relayed by Max on 2026-10-15. Quote it as it is; the attribution stays anonymous. */
export const ENGINEER_QUOTE = "With QualityLayer, developing software with agents finally feels like doing real engineering again.";
export const USER_QUOTE = {
  text: "I just wanted to say how much I LOVE QualityLayer. I feel like my productivity shot through the roof!",
  context: "Former Pilot Shell user, now using QualityLayer",
};

/** Conversation capabilities follow each supported agent’s native integration. */
export const CHAT_GUIDANCE = "Nothing to plan? Chat with your coding agent instead.";
