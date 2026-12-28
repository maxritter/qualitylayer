import { readFileSync } from "node:fs";
import { renderToReadableStream } from "react-dom/server.browser";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { INDIVIDUAL, TRIAL_DAYS } from "../lib/pricing";
import Legal from "./Legal";

async function html(path: string): Promise<string> {
  const stream = await renderToReadableStream(
    <HelmetProvider>
      <MemoryRouter initialEntries={[path]}>
        <Legal />
      </MemoryRouter>
    </HelmetProvider>,
  );
  await stream.allReady;
  return new Response(stream).text();
}

const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("the legal pages", () => {
  it("the terms sell the trial, the licence bought once and Business as the pricing page does", async () => {
    const page = text(await html("/terms"));
    expect(page).toContain(`You can try every feature for ${TRIAL_DAYS} days without paying, once per computer.`);
    expect(page).toContain(`on up to ${INDIVIDUAL.computers} computers`);
    expect(page).toContain(`${INDIVIDUAL.updateMonths} months of updates from the day you buy it`);
    expect(page).toContain("Every version from version 16 on that is released in that time is yours to use without a limit in time");
    expect(page).toContain("It never renews by itself.");
    expect(page).toContain("We offer no refunds beyond it. A consumer's statutory rights, including a right of withdrawal where one applies, are unaffected.");
    expect(page).toContain("Subscriptions bought earlier, including Pilot Shell and QualityLayer Individual, keep their price, access and terms.");
    expect(page).toContain("without limit for intent and gross negligence");
    expect(page).toContain("German law applies");
  });

  it("the repository's licence sells the same and names every encrypted folder", () => {
    const root = new URL("../../../../", import.meta.url);
    const licence = readFileSync(new URL("LICENSE", root), "utf8").replace(/\s+/g, " ");
    const folders = readFileSync(new URL(".github/private-folders.txt", root), "utf8").split("\n").filter((line) => line.endsWith("/**"));
    expect(folders.length).toBeGreaterThan(0);
    for (const folder of folders) expect(licence).toContain(folder.slice(0, -2));
    const named = licence.slice(licence.indexOf("only in encrypted form: -"), licence.indexOf("No key, credential")).match(/[\w.-]+(?:\/[\w.-]+)+\//g) ?? [];
    expect([...named].sort()).toEqual(folders.map((folder) => folder.slice(0, -2)).sort());
    expect(licence).toContain(`The trial lasts ${TRIAL_DAYS} days from first use, once per computer`);
    expect(licence).toContain(`It includes ${INDIVIDUAL.updateMonths} months of updates`);
    expect(licence).toContain("no further refund is offered");
    expect(licence).not.toMatch(/\[[A-Z]|Functional Source|FSL/);
  });
});
