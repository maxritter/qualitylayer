import { renderToReadableStream } from "react-dom/server.browser";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import Hero from "@/components/home/Hero";
import Sections from "@/components/home/Sections";
import { BANNED_WORDS } from "@/lib/banned-words";
import { FAQS } from "@/lib/content";
import { CHAT_GUIDANCE, DESCRIPTION, ENGINEER_QUOTE, LEDE_AGENTS, LEDE_LEAD, LEDE_REST, STORY_URL, USER_QUOTE } from "@/lib/product";
import { DownloadView } from "./Download";
import { readdirSync, readFileSync } from "node:fs";

/** The words of every page the redesign touches, read against the App's glossary. */

async function textOf(node: React.ReactNode): Promise<string> {
  const stream = await renderToReadableStream(<MemoryRouter>{node}</MemoryRouter>);
  await stream.allReady;
  const html = await new Response(stream).text();
  return html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replaceAll("&amp;", "&").replace(/\s+/g, " ");
}

describe("the site's copy", () => {
  it("summarizes visual planning and checked implementation with the current artifact name", async () => {
    const hero = await textOf(<Hero />);
    // The hero names one agent after another; screen readers and search read the sentence whole.
    expect(DESCRIPTION).toBe(`${LEDE_LEAD} ${LEDE_AGENTS}. ${LEDE_REST}`);
    expect(hero).toContain(DESCRIPTION);
    expect(hero).toContain(LEDE_LEAD);
    expect(hero).toContain(LEDE_REST);
  });

  it("opens the hero with version 16 and its open factories, and mentions no trial", async () => {
    const stream = await renderToReadableStream(<MemoryRouter><Hero /></MemoryRouter>);
    await stream.allReady;
    const html = await new Response(stream).text();
    const chip = html.match(/<a class="mx-chip ql-news"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? "";
    expect(chip).toContain(`href="${STORY_URL}"`);
    expect(chip).toContain("11 open-source factories");
    expect(html.indexOf("ql-news")).toBeLessThan(html.indexOf("mx-qbd"));
    expect(html).not.toMatch(/trial|14 days/i);
  });

  // The two legal pages keep the approved wording until Max approves the paid one.
  const PENDING_LEGAL = /^docs\/site\/src\/pages\/Legal(\.test)?\.tsx$/;
  it("never calls QualityLayer free, Fair Source or ending", () => {
    const root = new URL("../../../../", import.meta.url);
    const files = ["docs/site/src", "docs/docusaurus/docs", "docs/docusaurus/blog", "docs/docusaurus/scripts", "docs/img"].flatMap((dir) =>
      readdirSync(new URL(`${dir}/`, root), { recursive: true, encoding: "utf8" }).filter((name) => /\.(tsx?|css|mdx?|mjs|svg)$/.test(name) && !name.endsWith("copy.test.tsx")).map((name) => `${dir}/${name}`));
    const claim = /free for everyone|free to use(?! with your own agent subscriptions)|QualityLayer (?:16 )?is (?:also )?free|free,? source-available|fair source|FSL-1\.1|isAccessibleForFree: true|stops working once its licence|no backend and no account/i;
    const claiming = ["README.md", "docs/site/index.html", "docs/site/public/llms.txt", "docs/docusaurus/docusaurus.config.ts", "qualitylayer/PRODUCT.md", "qualitylayer/DESIGN.md", ...files]
      .filter((file) => !PENDING_LEGAL.test(file) && claim.test(readFileSync(new URL(file, root), "utf8")));
    expect(claiming).toEqual([]);
  });

  it("uses the glossary, not the App's internal words, on the home page and download page", async () => {
    const pages = {
      home: await textOf(<><Hero /><Sections /></>),
      download: await textOf(<DownloadView data={null} system={null} />),
    };
    for (const [name, words] of Object.entries(pages)) expect(words, name).not.toMatch(BANNED_WORDS);
  });

  it("keeps the questions in plain words too", () => {
    const strings = [DESCRIPTION, ...FAQS.flatMap((f) => [f.question, f.answer])];
    for (const s of strings) expect(s).not.toMatch(BANNED_WORDS);
  });

  it("calls the App the App", async () => {
    expect(await textOf(<Sections />)).not.toMatch(/cockpit/i);
  });

  it("explains Chat's supported agents, optional tools and move into the workflow", async () => {
    const home = await textOf(<Sections />);
    expect(home).toContain(CHAT_GUIDANCE);
    expect(await textOf(<Hero />)).not.toContain("Seven steps for Feature and Bugfix.");
    expect(await textOf(<Hero />)).not.toContain("Seven steps on every change");
    expect(home).not.toContain("Available on every task.");
    const tour = readFileSync(new URL("../components/home/Editorial.tsx", import.meta.url), "utf8");
    expect(tour).toContain('href="/docs/chat"');
    const guide = readFileSync(new URL("../../../docusaurus/docs/chat.mdx", import.meta.url), "utf8");
    expect(guide).toContain("direct conversation with any supported coding agent");
    expect(guide).toContain("questions appear above the message box");
    expect(guide).toContain("A Codex session started outside QualityLayer is read-only here; answer it in Codex");
    expect(guide).toContain("A Chat stays on your computer");
    expect(guide).toContain("before the build");
  });

  it("tells Pilot Shell users that nothing ends, and how to bring their memories", () => {
    const pilot = FAQS.find((faq) => faq.question === "I use Pilot Shell 11. What happens?")!.answer;
    expect(pilot).toContain("It keeps working, and your subscription and its price stay as they are.");
    expect(pilot).toContain("The same licence key works in QualityLayer");
    expect(pilot).toContain("review and import saved lessons");
    expect(pilot).toContain("Pilot memory folder, SQLite database, backup or exported files");
    const guide = readFileSync(new URL("../../../docusaurus/docs/moving-from-pilot-shell.mdx", import.meta.url), "utf8");
    expect(guide).toContain("| **Pilot memory folder** | The database and private knowledge together |");
    expect(guide).toContain("| **Exported memory files** | Markdown or JSONL exports you already have |");
  });

  it("shows one change from plan to checks, without quotes", async () => {
    const home = await textOf(<Sections />);
    expect(home).toContain("One change, from request to merge");
    expect(home).not.toContain(ENGINEER_QUOTE);
    expect(home).not.toContain(USER_QUOTE.text);
  });
});
