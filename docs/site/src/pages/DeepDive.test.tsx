// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeepDive from "@/pages/DeepDive";
import { FILMS } from "@/lib/films";

let send: ReturnType<typeof vi.fn>;
beforeEach(() => {
  send = vi.fn();
  vi.stubGlobal("fetch", send);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const page = () => render(<HelmetProvider><MemoryRouter initialEntries={["/inside"]}><DeepDive /></MemoryRouter></HelmetProvider>);

describe("the deep dive page", () => {
  it("plays the whole film without a sign-up, and loads it only after a click", () => {
    const view = page();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(view.container.querySelector("form")).toBeNull();
    expect(view.container.querySelector("video")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Play Inside QualityLayer, \d+ minutes$/ }));
    const video = view.container.querySelector("video")!;
    expect(video.getAttribute("src")).toBe(FILMS.inside.src);
    expect(video.hasAttribute("controls")).toBe(true);
    expect(video.hasAttribute("autoplay")).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });

  it("says how long the published film runs", () => {
    page();
    const minutes = Math.round(FILMS.inside.duration / 60);
    expect(document.body.textContent).toContain(`Deep dive · ${minutes} min`);
    expect(screen.getByRole("button", { name: `Play Inside QualityLayer, ${minutes} minutes` })).toBeTruthy();
  });

  it("offers no newsletter, promotion code or unsubscribe state", () => {
    page();
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/newsletter|unsubscribe|% off|email/i);
    expect(screen.getByRole("link", { name: "Download QualityLayer" }).getAttribute("href")).toBe("/download");
  });
});
