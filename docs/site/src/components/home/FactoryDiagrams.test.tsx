// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { FactoryArchitecture } from "./FactoryDiagrams";

afterEach(cleanup);

it("opens on what runs on your computer, without naming the agents again", () => {
  render(<FactoryArchitecture />);
  const panel = within(screen.getByRole("tabpanel", { name: "On your computer" }));
  expect(panel.getByText("Your agent")).toBeTruthy();
  expect(panel.queryByText("Claude Code")).toBeNull();
});

it("moves between its diagrams by click and by arrow keys", () => {
  render(<FactoryArchitecture />);
  fireEvent.click(screen.getByRole("tab", { name: "How a factory runs" }));
  expect(within(screen.getByRole("tabpanel", { name: "How a factory runs" })).getByRole("img")).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("tab", { name: "How a factory runs" }), { key: "ArrowRight" });
  const stack = screen.getByRole("tab", { name: "What it is made of" });
  expect(stack.getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(stack);
  fireEvent.keyDown(stack, { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "On your computer" }).getAttribute("aria-selected")).toBe("true");
});
