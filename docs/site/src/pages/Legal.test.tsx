import { readFileSync } from "node:fs";
import { renderToReadableStream } from "react-dom/server.browser";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { BANNED_WORDS } from "../lib/banned-words";
import { LEGAL_PATHS, SELLER } from "../lib/legal";
import { INDIVIDUAL, TRIAL_DAYS } from "../lib/pricing";
import { CONTACT_EMAIL } from "../lib/product";
import { PUBLIC_PAGES } from "../lib/seo";
import { render } from "../prerender";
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
  it.each(LEGAL_PATHS)("%s is one page with one heading and the site's frame", async (path) => {
    const page = await html(path);
    expect(page.match(/<h1[ >]/g)).toHaveLength(1);
    expect(page.match(/<main[ >]/g)).toHaveLength(1);
    expect(text(page)).not.toMatch(BANNED_WORDS);
  });

  it.each(LEGAL_PATHS)("%s has its own route, search metadata and prerendered page", async (path) => {
    const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
    expect(app).toContain(`<Route path="${path}" element={<Legal />} />`);
    const metadata = PUBLIC_PAGES[path];
    expect(metadata?.title).toBeTruthy();
    const { head, body } = await render(path);
    expect(head).toContain(metadata.title);
    expect(body.match(/<h1[ >]/g)).toHaveLength(1);
  });

  it("the imprint names the seller, the address, the contact, the VAT ID and the content's owner", async () => {
    const page = text(await html("/imprint"));
    expect(page).toContain("§ 5 DDG");
    for (const fact of [SELLER.name, SELLER.street, SELLER.city, CONTACT_EMAIL, `§ 27a UStG: ${SELLER.vatId}`, "§ 18 (2) MStV"]) expect(page).toContain(fact);
    // The DDG replaced the TMG in May 2024; the EU dispute platform closed in July 2025.
    expect(page).not.toMatch(/TMG|ec\.europa\.eu\/consumers\/odr/);
  });

  it("each page shows the date its approved wording last changed", async () => {
    expect(text(await html("/privacy"))).toContain("Last updated 27 December 2026");
    expect(text(await html("/terms"))).toContain("Last updated 22 December 2026");
  });

  it("the privacy policy tells the links people share now from those of older versions", async () => {
    const page = text(await html("/privacy"));
    const older = page.indexOf("Services for older versions");
    const now = page.indexOf(
      "When you share a page as a link, QualityLayer uploads that page to ShipStatic (Enhanced SRL, Romania), which stores and serves it and records your IP address. ShipStatic can read it, also with a password. ShipStatic says that providers it uses, such as Cloudflare, operate outside the EEA under Standard Contractual Clauses. It is deleted when the link ends, unless you keep it there. Nothing is uploaded until you create a link. If you add your own ShipStatic key, it stays on your computer. QualityLayer sends it only to ShipStatic, to create, list and delete links in your account.",
    );
    expect(now).toBeGreaterThan(0);
    expect(now).toBeLessThan(older);
    expect(page.indexOf("Old share links.")).toBeGreaterThan(older);
  });

  it("no legal page calls QualityLayer free, offers a refund or keeps an open point", async () => {
    for (const path of LEGAL_PATHS) {
      const page = text(await html(path));
      expect(page).not.toMatch(/\bfree\b|forever|Functional Source|FSL|money[- ]back|\[[A-Z]/i);
    }
  });

  it("the privacy policy says what the licence, the trial, billing and older versions leave with whom", async () => {
    const page = text(await html("/privacy"));
    expect(page).toContain("Pilot Shell 11 asks Polar directly");
    for (const recipient of ["Vercel Web Analytics", "Vercel Speed Insights", "Cloudflare", "GitHub", "osv.dev", "Google Workspace", "Polar Software, Inc.", "Resend, Inc.", "Upstash, Inc.", "Neon"]) expect(page).toContain(recipient);
    expect(page).toContain("Setup downloads the scanner tools from GitHub Releases; a scan does not download them.");
    expect(page).toContain("scans then send no package names. The local copy is downloaded from Google's servers and refreshed from there.");
    expect(page).toContain("The App sends no usage events.");
    // build-all.sh injects Web Analytics into the docs too.
    expect(page).toContain("Vercel Web Analytics counts page views on the website and in the docs");
    expect(page).toContain("§ 25 (2) No. 2 TDDDG");
    expect(page).toContain("Bayerisches Landesamt für Datenschutzaufsicht");
    // What the client and the backend do: licensing-client/identity.ts, api/trial/start.ts, api/billing.ts.
    for (const fact of [
      "The App checks your licence once a day.",
      "the computer's name, the first characters of that code and the product's name",
      "one-way keyed hash of the computer's code",
      "at most a day",
      "it keeps you signed in for 1 hour",
      "The code is valid for 10 minutes",
      "Your address then stays marked as unsubscribed",
      "our service passes your IP address to Polar",
      "Upstash keeps that answer for 40 days",
      "end after 14 days",
      "end after 90 days",
    ]) expect(page).toContain(fact);
  });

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
