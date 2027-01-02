import type { SidebarsConfig } from "@docusaurus/plugin-content-docs";
// Written by scripts/blueprint-pages.mjs: the five groups of blueprints.
import blueprints from "./blueprint-sidebar.json";

const sidebars: SidebarsConfig = {
  docsSidebar: [
    { type: "category", label: "Get started", collapsed: false, items: [
      "intro", "install", "first-task", "work-in-your-agent", "agents/native", "agents/other", "machines",
    ] },
    { type: "category", label: "Workflow", collapsed: false, items: [
      "steps/plan", "steps/implement", "steps/verify", "steps/pull-request",
      "factories/index", "factories/components", "factories/authoring", "factories/triggers",
    ] },
    { type: "category", label: "Blueprints", collapsed: false, items: [
      { type: "link", label: "Overview", href: "/docs/factories#blueprints" },
      ...(blueprints as Extract<SidebarsConfig[string], readonly unknown[]>),
    ] },
    { type: "category", label: "App", collapsed: false, items: [
      "app", "chat", "artifacts", "reference/code-health", "memory", "automations",
    ] },
    { type: "category", label: "Reference", collapsed: false, items: [
      "reference/commands", "reference/settings", "reference/factory-schema", "reference/component-protocol",
      "reference/files", "reference/changelog",
    ] },
  ],
};

export default sidebars;
