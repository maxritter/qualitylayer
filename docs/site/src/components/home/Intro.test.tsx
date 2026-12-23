// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import Intro from "./Intro";

afterEach(cleanup);

it("puts the agents, their models and the skills in one section, then the review across models", () => {
  const { container } = render(<Intro />);
  const ids = [...container.querySelectorAll("section")].map(section => section.id);
  expect(ids).toEqual(["agents", "skills"]);
  const agents = within(container.querySelector("#agents") as HTMLElement);
  expect(agents.getAllByRole("heading", { level: 3 }).map(heading => heading.textContent)).toEqual(["With the models you already pay for", "Ask in plain words"]);
  const asks = agents.getByRole("list", { name: "Skills, with what you say" });
  expect(within(asks).getAllByRole("listitem").map(item => item.querySelector("b")?.textContent)).toEqual(["Plan and build", "Chat", "Designs", "Security", "Tasks"]);
  expect(agents.getByRole("link", { name: "More about the skills" }).getAttribute("href")).toBe("/docs/agents/native#the-six-skills");
});

it("shows the review across models as one example exchange between two agents", () => {
  render(<Intro />);
  const review = screen.getByRole("region", { name: "Independent review across models" });
  const example = within(review).getByRole("figure", { name: "Example: Codex reviews a change built by Claude Code" });
  expect(within(example).getByText("Example")).toBeTruthy();
  expect([...example.querySelectorAll(".sk-win")].map(win => win.getAttribute("data-agent"))).toEqual(["claude-code", "codex"]);
});

it("lists the models once, as still rows", () => {
  render(<Intro />);
  const models = screen.getByRole("list", { name: "Models" });
  expect(within(models).getAllByRole("listitem").map(item => item.textContent)).toEqual([
    "Opus 5.6", "Sonnet 5.6", "Fable 5.2", "Haiku 5.5", "GPT-6.3 Astra", "Grok 4.7", "Gemini 4 Neon",
  ]);
  expect(document.querySelector(".mx-track")).toBeNull();
});
