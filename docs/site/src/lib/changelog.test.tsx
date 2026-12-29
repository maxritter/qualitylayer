// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReleaseMarkdown from "../../../docusaurus/src/components/ReleaseMarkdown";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); location.hash = ""; });

describe("native changelog", () => {
  it("escapes raw HTML and blocks executable links while preserving paragraphs, code, nested headings and lists", () => {
    const { container } = render(<ReleaseMarkdown notes={'Intro **bold**.\n\n## Fixed\n\n- [Read](https://example.test/release)\n- [Unsafe](javascript:alert%281%29)\n\n```sh\nqualitylayer update\n```\n\n<script>alert(1)</script>\n<!-- qualitylayer-candidate:private-marker -->'} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(screen.getByRole("link", { name: "Read" }).getAttribute("rel")).toContain("noopener");
    expect(screen.getByRole("heading", { name: "Fixed" }).tagName).toBe("H3");
    expect(container.querySelector("pre code")?.textContent).toBe("qualitylayer update");
    expect(container.textContent).not.toContain("private-marker");
  });
});
