import { renderToReadableStream } from "react-dom/server.browser";
import { describe, expect, it } from "vitest";
import { type Packages } from "@/lib/downloads";
import { DownloadView } from "./Download";

const asset = (id: string, file: string, size: number) => ({ id, name: file, url: `https://github.com/maxritter/qualitylayer/releases/download/v12.0.0/${file}`, size });
const PACKAGES: Packages = {
  version: "12.0.0",
  published: "2026-10-12T02:10:53Z",
  packages: [
    asset("macos-arm64", "QualityLayer-12.0.0-macos-arm64.dmg", 84_300_000),
    asset("macos-x64", "QualityLayer-12.0.0-macos-x64.dmg", 88_100_000),
    asset("windows-x64", "QualityLayer-12.0.0-x64-setup.exe", 61_900_000),
    asset("linux-x64", "QualityLayer-12.0.0-linux-x64.AppImage", 97_000_000),
    asset("linux-arm64", "QualityLayer-12.0.0-linux-arm64.AppImage", 95_200_000),
  ],
};

async function html(node: React.ReactNode): Promise<string> {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return new Response(stream).text();
}

/** The markup of the card holding this heading: from its opening tag to the next card's. */
const cardOf = (markup: string, heading: string) => {
  const cards = markup.split('<div class="ap-os"').slice(1);
  return cards.find((card) => card.includes(`<b>${heading}</b>`))!;
};

describe("the cards", () => {
  it("links each card to the package the release names and shows its size", async () => {
    const markup = await html(<DownloadView data={PACKAGES} system={null} />);
    const windows = cardOf(markup, "Windows");
    expect(windows).toContain('href="https://github.com/maxritter/qualitylayer/releases/download/v12.0.0/QualityLayer-12.0.0-x64-setup.exe"');
    expect(windows).toContain("62 MB");
    expect(windows).toContain("x64 · no admin needed");
    expect(windows).not.toContain("ARM64");

    const linux = cardOf(markup, "Linux");
    expect(linux).toContain("QualityLayer-12.0.0-linux-x64.AppImage");
    expect(linux).toContain("97 MB");
    expect(linux).toContain("QualityLayer-12.0.0-linux-arm64.AppImage");
    expect(linux).toContain("ARM64 version");

    expect(markup).toContain("QualityLayer-12.0.0-macos-arm64.dmg");
    expect(markup).toContain("84 MB");
    expect(markup).toContain("QualityLayer-12.0.0-macos-x64.dmg");
    expect(markup).toContain("88 MB");
  });

  it("still shows every card when the release list is unavailable, linking to the releases page with no size", async () => {
    const markup = await html(<DownloadView data={null} system="linux" />);
    expect(markup).toContain("<b>macOS</b>");
    expect(markup).toContain("<b>Windows</b>");
    expect(markup).toContain('href="https://github.com/maxritter/qualitylayer/releases"');
    expect(markup).not.toMatch(/\d+ MB/);
  });
});
