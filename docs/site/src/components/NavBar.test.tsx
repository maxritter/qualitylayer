// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import NavBar from "./NavBar";

const viewport = vi.hoisted(() => ({ narrow: false }));
vi.mock("@/hooks/useNarrow", () => ({ useNarrow: () => viewport.narrow }));

afterEach(cleanup);

function CurrentPage() {
  const { pathname } = useLocation();
  return <output aria-label="Current page">{pathname}</output>;
}

describe("the main navigation", () => {
  it.each([false, true])("puts Pricing between How it works and Docs, and a link closes the phone menu (narrow: %s)", async (narrow) => {
    viewport.narrow = narrow;
    render(<MemoryRouter><NavBar /><CurrentPage /></MemoryRouter>);
    if (narrow) fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    const nav = await screen.findByRole("navigation", { name: narrow ? "Mobile" : "Main" });
    const links = within(nav).getAllByRole("link");
    const workflow = within(nav).getByRole("link", { name: "How it works" });
    const pricing = within(nav).getByRole("link", { name: "Pricing" });
    const docs = within(nav).getByRole("link", { name: "Docs" });
    expect(pricing.getAttribute("href")).toBe("/pricing");
    expect(links.indexOf(pricing)).toBe(links.indexOf(workflow) + 1);
    expect(links.indexOf(docs)).toBe(links.indexOf(pricing) + 1);
    fireEvent.click(workflow);
    await waitFor(() => expect(screen.getByLabelText("Current page").textContent).toBe("/"));
    if (narrow) await waitFor(() => expect(screen.queryByRole("navigation", { name: "Mobile" })).toBeNull());
  });

  it.each([false, true])("links to the Docusaurus blog beside Docs (narrow: %s)", async (narrow) => {
    viewport.narrow = narrow;
    render(<MemoryRouter><NavBar /></MemoryRouter>);
    if (narrow) fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    const nav = await screen.findByRole("navigation", { name: narrow ? "Mobile" : "Main" });
    const links = within(nav).getAllByRole("link");
    const docs = within(nav).getByRole("link", { name: "Docs" });
    const blog = within(nav).getByRole("link", { name: "Blog" });
    expect(docs.getAttribute("href")).toBe("/docs/");
    expect(blog.getAttribute("href")).toBe("/blog");
    expect(links.indexOf(blog)).toBe(links.indexOf(docs) + 1);
  });

  it.each(["Close", "Escape", "backdrop"])("dismisses the phone menu through %s", async (action) => {
    viewport.narrow = true;
    render(<MemoryRouter><NavBar /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    await screen.findByRole("navigation", { name: "Mobile" });
    if (action === "Close") fireEvent.click(screen.getByRole("button", { name: "Close" }));
    else if (action === "Escape") fireEvent.keyDown(document, { key: "Escape" });
    else {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const overlay = document.querySelector('[data-slot="sheet-overlay"]');
      if (!overlay) throw new Error("Phone menu backdrop is absent");
      fireEvent.pointerDown(overlay, { button: 0, pointerType: "mouse" });
      fireEvent.pointerUp(overlay, { button: 0, pointerType: "mouse" });
      fireEvent.click(overlay);
    }
    await waitFor(() => expect(screen.queryByRole("navigation", { name: "Mobile" })).toBeNull());
  });
});
