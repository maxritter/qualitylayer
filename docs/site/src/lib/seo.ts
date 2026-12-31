import { SHARE_DESCRIPTION, SITE_URL } from "./product.ts";
import { DEEP_DIVE_PATH, DEEP_DIVE_POSTER, DEEP_DIVE_TITLE } from "./deep-dive.ts";
import { FILMS } from "./films.ts";
import { BUSINESS, formatPrice, INDIVIDUAL, TRIAL_DAYS } from "./pricing.ts";

export const PUBLIC_PAGES = {
  "/": { title: "QualityLayer | Software factory as code for coding agents", description: SHARE_DESCRIPTION },
  "/pricing": {
    title: "QualityLayer pricing: buy it once, or pay per seat",
    description: `QualityLayer costs ${formatPrice(INDIVIDUAL.once)} once for one person, with a year of updates. Companies pay ${formatPrice(BUSINESS.monthly)} a seat a month. Try everything for ${TRIAL_DAYS} days first.`,
  },
  "/inside": {
    title: "Inside QualityLayer: an AI software factory with humans in the loop",
    description: "See how QualityLayer keeps humans in the loop, from the first question to the plan, code checks and pull request.",
  },
  "/download": {
    title: "Download QualityLayer for macOS, Windows and Linux",
    description: "Try the QualityLayer App for 14 days on macOS, Windows or Linux, without a card. Or install the command line on a server, in WSL or in a container.",
  },
  "/compare": {
    title: "Compare QualityLayer with spec tools and coding agents",
    description: "Compare QualityLayer with Spec Kit, OpenSpec, Claude Code, Cursor and Codex plan modes, and agents like Devin: planning, review, price and licence.",
  },
  "/compare/superpowers": {
    title: "QualityLayer vs Superpowers: skills, approvals and evidence",
    description: "Compare Superpowers' test-driven skills for Claude Code and Codex with QualityLayer's visual Plan, recorded verification and human review.",
  },
  "/compare/bmad-method": {
    title: "QualityLayer vs BMAD Method: planning artifacts and review",
    description: "Compare BMAD's agile planning paths and parallel review with QualityLayer's approved visual Plan and recorded checks.",
  },
  "/compare/gsd": {
    title: "QualityLayer vs GSD (Get Shit Done): spec loop and proof",
    description: "Compare GSD's discuss, plan, execute, verify and ship loop with QualityLayer's approvals, verification evidence and pull request follow-up.",
  },
  "/compare/traycer": {
    title: "QualityLayer vs Traycer: desktop apps for coding agents",
    description: "Compare Traycer's parallel agents, artifacts and tickets with QualityLayer's approved Plan, recorded verification and human review.",
  },
  "/compare/compound-engineering": {
    title: "QualityLayer vs Compound Engineering: plans and reviews",
    description: "Compare Every's Compound Engineering plugin with QualityLayer: planning, review against the plan, saved lessons and recorded evidence.",
  },
  "/compare/claude-code-plan-mode": {
    title: "QualityLayer vs Claude Code plan mode: plan, build, verify",
    description: "Compare Claude Code's built-in plan mode with QualityLayer's plan, build, verify and review flow inside Claude Code, with your own Claude plan.",
  },
  "/compare/cursor-plan-mode": {
    title: "QualityLayer vs Cursor plan mode: planning and verification",
    description: "Compare Cursor's plan mode and Projects with QualityLayer's visual Plan, recorded verification and review across coding agents.",
  },
  "/compare/codex-plan-mode": {
    title: "QualityLayer vs Codex plan mode: approve the plan and result",
    description: "Compare Codex's plan mode with QualityLayer inside Codex: approve a visual Plan, have another agent check the result, with your own Codex plan.",
  },
  "/compare/humanlayer": {
    title: "QualityLayer vs HumanLayer: planning, proof and review",
    description: "Compare QualityLayer and HumanLayer on agent support, collaborative planning, verification and human review.",
  },
  "/compare/spec-kit": {
    title: "QualityLayer vs GitHub Spec Kit: specs, proof and review",
    description: "Compare GitHub Spec Kit's customizable spec workflows with QualityLayer's visual planning, recorded checks and human approval.",
  },
  "/compare/openspec": {
    title: "QualityLayer vs OpenSpec: change proposals and verification",
    description: "Compare OpenSpec's flexible change proposals, spec updates and verification with QualityLayer's visual planning, recorded evidence and human review.",
  },
  "/compare/kiro": {
    title: "QualityLayer vs Kiro: spec workflows and code verification",
    description: "Compare Kiro's integrated specs and property-based testing with QualityLayer's Claude Code and Codex workflow, recorded verification and human review.",
  },
  "/compare/task-master": {
    title: "QualityLayer vs Task Master: PRD tasks and verification",
    description: "Compare Task Master's PRD-to-task workflow for Cursor and Claude Code with QualityLayer's visual Plan, recorded verification and human review.",
  },
  "/compare/cline": {
    title: "QualityLayer vs Cline: Plan and Act mode or an approved Plan",
    description: "Compare Cline's Plan and Act modes and step-by-step approvals with QualityLayer's approved Plan, recorded verification and review before the pull request.",
  },
  "/compare/aider": {
    title: "QualityLayer vs Aider: terminal pair programming and review",
    description: "Compare Aider's ask and architect modes, auto commits and test runs with QualityLayer's approved Plan, tested build and recorded verification.",
  },
  "/compare/github-copilot-coding-agent": {
    title: "QualityLayer vs Copilot cloud agent: a local alternative",
    description: "Compare GitHub Copilot's paid cloud agent with QualityLayer on your computer: who approves the plan, how the result is checked and how the PR opens.",
  },
  "/compare/devin": {
    title: "QualityLayer vs Devin: an approved-Plan alternative",
    description: "Compare Devin's paid cloud sessions, test recordings and Devin Review with QualityLayer: an approved Plan and evidence for each agreed outcome.",
  },
  "/compare/claude-squad": {
    title: "QualityLayer vs Claude Squad: parallel sessions and review",
    description: "Compare Claude Squad's parallel terminal sessions for Claude Code, Codex and Aider with QualityLayer's plan, verify and review flow for each change.",
  },
  "/compare/conductor": {
    title: "QualityLayer vs Conductor: parallel workspaces and proof",
    description: "Compare Conductor's parallel workspaces for Claude Code, Codex, Cursor and OpenCode with QualityLayer's approved Plan and recorded verification.",
  },
  "/best-spec-driven-development-tools": {
    title: "Best spec-driven development tools compared | QualityLayer",
    description: "Compare spec-driven development tools, from GitHub Spec Kit, OpenSpec and Superpowers to Kiro and QualityLayer, by workflow, review and verification.",
  },
  "/imprint": {
    title: "Imprint | QualityLayer",
    description: "Who sells QualityLayer and how to reach us: address, e-mail and VAT ID.",
  },
  "/privacy": {
    title: "Privacy policy | QualityLayer",
    description: "What QualityLayer sends, to whom, why and for how long, and your rights under the GDPR.",
  },
  "/terms": {
    title: "Terms of service | QualityLayer",
    description: "The terms for qualitylayer.dev and the QualityLayer App and CLI.",
  },
} as const;

export const DEEP_DIVE_STRUCTURED_DATA = [
  {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": `${SITE_URL}${DEEP_DIVE_PATH}#webpage`,
    url: `${SITE_URL}${DEEP_DIVE_PATH}`,
    name: PUBLIC_PAGES[DEEP_DIVE_PATH].title,
    description: PUBLIC_PAGES[DEEP_DIVE_PATH].description,
    breadcrumb: { "@id": `${SITE_URL}${DEEP_DIVE_PATH}#breadcrumbs` },
    mainEntity: { "@id": `${SITE_URL}${DEEP_DIVE_PATH}#film` },
  },
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "@id": `${SITE_URL}${DEEP_DIVE_PATH}#breadcrumbs`,
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
      { "@type": "ListItem", position: 2, name: DEEP_DIVE_TITLE, item: `${SITE_URL}${DEEP_DIVE_PATH}` },
    ],
  },
  {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    "@id": `${SITE_URL}${DEEP_DIVE_PATH}#film`,
    name: DEEP_DIVE_TITLE,
    description: "Watch Inside QualityLayer, a deep dive into building software with coding agents.",
    thumbnailUrl: `${SITE_URL}${DEEP_DIVE_POSTER}`,
    uploadDate: "2026-10-29",
    duration: `PT${FILMS.inside.duration}S`,
    contentUrl: FILMS.inside.src,
  },
];

export const INDEXABLE_ROBOTS = "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1";

const PRIVATE_PAGES = {
  "/open": {
    title: "Open in the QualityLayer App",
    description: "Open the question or the task from the message in the QualityLayer App.",
    robots: "noindex",
  },
  "/billing": {
    title: "Billing | QualityLayer",
    description: "Your QualityLayer licence, updates, invoices and seats.",
    robots: "noindex, nofollow",
  },
  "/checkout/success": {
    title: "Your purchase | QualityLayer",
    description: "Check your payment and activate QualityLayer with your licence key.",
    robots: "noindex, nofollow",
  },
} as const;

export function pageMetadata(pathname: string) {
  const page = PUBLIC_PAGES[pathname as keyof typeof PUBLIC_PAGES];
  const privatePath = pathname.startsWith("/open/") ? "/open" : pathname;
  const privatePage = PRIVATE_PAGES[privatePath as keyof typeof PRIVATE_PAGES];
  return {
    title: page?.title ?? privatePage?.title ?? "QualityLayer",
    description: page?.description ?? privatePage?.description ?? "Open your QualityLayer task in the App.",
    canonicalUrl: `${SITE_URL}${pathname}`,
    robots: page ? INDEXABLE_ROBOTS : privatePage?.robots ?? "noindex, follow",
  };
}

/** Keep JSON text inside its inert script element, even if content contains HTML. */
export function serializeStructuredData(data: object | object[]) {
  return JSON.stringify(data).replaceAll("<", "\\u003c");
}
