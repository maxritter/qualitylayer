import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FAQS, PRICING_FAQS } from "./content";
import { INSTALL_COMMAND, LICENSE_URL, SITE_URL } from "./product";
import { FACTORY_SOURCE_CODE, SOFTWARE_APPLICATION } from "./structured-data";

describe("FAQ", () => {
  it("answers in plain text, so structured data can reuse it", () => {
    for (const faq of FAQS) {
      expect(faq.question.endsWith("?")).toBe(true);
      expect(faq.answer).not.toMatch(/<[^>]+>/);
    }
  });

  it("asks each question once", () => {
    const home = FAQS.map((faq) => faq.question);
    expect(new Set(home).size).toBe(home.length);
  });

  it("keeps feedback diagnostics in the privacy docs rather than the marketing FAQ", () => {
    expect(FAQS.some((faq) => /Send feedback/i.test(faq.question))).toBe(false);
    const docs = readFileSync(new URL("../../../docusaurus/docs/reference/files.mdx", import.meta.url), "utf8");
    expect(docs).toMatch(/feedback/i);
    expect(docs).toMatch(/screenshots/i);
    expect(docs).toMatch(/QualityLayer version, operating system, architecture, agent version, current page and error count/i);
    expect(docs).toContain("prefilled GitHub issue");
    expect(docs).toContain("never your account name, email, repository paths or terminal logs");
  });

  it("explains local plans without hiding the coding agent's provider", () => {
    const answer = FAQS.find(({ question }) => question === "Where do my code and plans live?")?.answer;
    expect(answer).toContain("pages, plans and evidence as files in your project");
    expect(answer).toContain("doesn’t host your code or project work");
    expect(answer).toContain("provider under your own account and settings");
  });

  it("says which source is readable, encrypted and open, and leaves prices to the pricing page", () => {
    expect(FAQS).toHaveLength(7);
    const source = FAQS.find(({ question }) => question === "Can I read the source?")!.answer;
    expect(source).toContain("The licence check, the workflow engine, billing and the release build are encrypted.");
    expect(source).toContain("factory/ are open source under Apache-2.0");
    for (const faq of FAQS) expect(`${faq.question} ${faq.answer}`, faq.question).not.toMatch(/trial|seat|checkout|€/i);
  });

  it("answers the six questions about buying", () => {
    expect(PRICING_FAQS).toHaveLength(6);
    const answers = PRICING_FAQS.map(({ answer }) => answer).join(" ");
    for (const fact of ["another year of updates for €79", "for 14 days from your first run, once per computer"]) expect(answers).toContain(fact);
  });

  it("calls the second opinion one thing", () => {
    for (const faq of FAQS) expect(faq.answer).not.toMatch(/vendor/i);
  });

  it("names only the agents the App sets up", () => {
    for (const faq of FAQS) expect(faq.answer).not.toMatch(/grok bot|muse code/i);
  });

  it("never counts the supported agents, which change as agents are added", () => {
    const counted = /\b(two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(coding\s+)?agents\b/i;
    for (const faq of FAQS) expect(faq.answer, faq.question).not.toMatch(counted);
  });
});

describe("product facts", () => {
  it("serves the installer from the product's own domain", () => {
    expect(INSTALL_COMMAND).toBe(`curl -fsSL ${SITE_URL}/install.sh | bash`);
    expect(SITE_URL).toBe("https://qualitylayer.dev");
  });

  it("ties the open factories to the paid product for search engines", () => {
    expect(SOFTWARE_APPLICATION.license).toBe(LICENSE_URL);
    expect(FACTORY_SOURCE_CODE.targetProduct).toEqual({ "@id": SOFTWARE_APPLICATION["@id"] });
  });
});
