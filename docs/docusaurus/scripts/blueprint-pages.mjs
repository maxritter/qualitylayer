// One docs page per blueprint, written from factory/blueprints/*, and the sidebar's list of them.
// `node scripts/blueprint-pages.mjs` writes them; `--check` (the docs build) fails when they differ.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const source = fileURLToPath(new URL("../../../factory/blueprints/", import.meta.url));
const pages = fileURLToPath(new URL("../docs/factories/blueprints/", import.meta.url));
const list = fileURLToPath(new URL("../blueprint-sidebar.json", import.meta.url));

/** The groups and their names, as the Factories page of the App has them. */
const GROUPS = {
  build: "Build",
  quality: "Quality",
  security: "Security",
  upkeep: "Upkeep",
  requests: "Issues and pull requests",
};

const read = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const load = (path) => yaml.load(read(path));
const ext = (node) => node?.["x-qualitylayer"] ?? {};
const filesOf = (dir) => (existsSync(dir) ? readdirSync(dir).sort() : []);
const frontmatter = (path) => yaml.load(read(path).split("---\n")[1] ?? "") ?? {};
const code = (words) => words.map((word) => `\`${word}\``).join(", ");

function blueprint(name) {
  const dir = `${source}${name}/`;
  return {
    name,
    meta: load(`${dir}component.yaml`),
    factory: load(`${dir}factory.yaml`),
    prompts: filesOf(`${dir}stages`),
    automations: filesOf(`${dir}automations`).map((id) => ({ id, ...frontmatter(`${dir}automations/${id}/automation.md`) })),
  };
}

const stagesOf = ({ factory }) => Object.values(factory.blueprint.stages);
const gatesOf = (stage) => Object.values(stage.gates ?? {});
const approvalsOf = (stage) => gatesOf(stage).filter((gate) => ext(gate).kind === "approve");

const EVENTS = {
  "issue.labeled": (trigger) => `An issue gets the label ${code(trigger.filter?.labels ?? [])}`,
  "pull_request.checks_failed": () => "The checks of a pull request fail",
};

const CRONS = {
  "*/5 * * * *": "Every five minutes",
  "13 * * * *": "Every hour, at minute 13",
  "0 7 * * 1": "Every Monday at 07:00 UTC",
};

function startOfTrigger(trigger) {
  const words = trigger.provider === "schedule" ? CRONS[trigger.schedule?.cron] : EVENTS[trigger.event]?.(trigger);
  if (!words) throw new Error(`blueprint-pages: no words for the trigger ${JSON.stringify(trigger)}`);
  return words;
}

const triggersOf = ({ automations }) => automations.flatMap((automation) => automation.triggers ?? []);
const fence = (command) => `\`\`\`sh\n${command}\n\`\`\``;

function startsWith(one) {
  const { name, factory } = one;
  const triggers = triggersOf(one);
  const command = fence(`qualitylayer task start "<request>" --factory ql/${name}`);
  if (triggers.length > 0) {
    const lines = triggers.map(startOfTrigger).join(", or ");
    return `**${lines}.** It arrives switched off. Switch it on under the factory's **Automations**, or tell your agent ([how triggers work](../triggers.mdx#switch-on)).`;
  }
  if (ext(factory).runs === "background") return `Your agent starts it when you ask for it by name, and you find it under the factory's **Runs**:\n\n${command}`;
  if (ext(factory).kind === "review")
    return `Choose **+ New › Review** in the App and name a pull request, or ask your agent. It runs:\n\n${fence(`qualitylayer task start "<pull request link>" --factory ql/${name}`)}`;
  return `Choose it in **New task** in the App, or ask your agent. It runs:\n\n${command}`;
}

function asksYou(one) {
  if (ext(one.factory).runs === "background") return "Nothing. Your agent works through it alone, and it never pushes or publishes.";
  const lines = stagesOf(one).flatMap((stage) => approvalsOf(stage).map((gate) => `- **${stage.displayName}:** ${gate.prompt}`));
  if (lines.length === 0) return "Nothing. It reports, and you decide what to do with the report.";
  const publishes = stagesOf(one).some((stage) => gatesOf(stage).some((gate) => ext(gate).kind === "publish"));
  if (publishes) lines.push("- **Pull request:** only when you choose to open one. You see the title and text first.");
  return lines.join("\n");
}

/** The words of a stage's node: its step colour and icon by the surface it uses. */
function nodeOf(id, stage) {
  const surface = ext(stage).surface ?? (id === "plan" || id === "verify" ? id : id === "implement" ? "build" : "stage");
  const look = {
    plan: { icon: "file-text", tone: "plan" },
    build: { icon: "code-xml", tone: "implement" },
    checks: { icon: "square-terminal", tone: "verify" },
    reviews: { icon: "shield-check", tone: "verify" },
    verify: { icon: "badge-check", tone: "verify" },
    stage: { icon: "search" },
  }[surface];
  return { ...look, label: stage.displayName, ...(approvalsOf(stage).length > 0 ? { detail: "You approve" } : {}) };
}

/** The stages as one picture. A single stage stands between what starts it and where its result is. */
function picture(one) {
  const entries = Object.entries(one.factory.blueprint.stages);
  const stages = entries.map(([id, stage]) => nodeOf(id, stage));
  const label = `The stages: ${stages.map((node) => node.label).join(", ")}`;
  const nodes =
    stages.length > 1
      ? stages
      : [
          triggersOf(one).length > 0 ? { icon: "clock", label: "It starts by itself" } : { icon: "message-square", label: "You ask for it" },
          ...stages,
          { icon: "file-text", label: "You read the result", detail: "Under Runs" },
        ];
  return `<Flow\n  label=${JSON.stringify(label)}\n  nodes={${JSON.stringify(nodes)}}\n/>`;
}

function stageTable(one) {
  const stages = stagesOf(one);
  const rows = stages.map((stage) => `| ${stage.displayName} | ${cell(plain(stage.outputs))} |`);
  const endsEarly = stages.some((stage) => Array.isArray(stage.to) && stage.to.some((way) => way.when?.startsWith("Nothing to do")));
  const table = `| Stage | What you get from it |\n| --- | --- |\n${rows.join("\n")}`;
  return endsEarly ? `${table}\n\nWhen there is nothing to do, it says so and changes nothing.` : table;
}

/** A stage's words are written for agents; these say the same to the reader. */
const PLAIN = [
  ["the person decides", "you decide"],
  ["the person can", "you can"],
  ["for the person", "for you"],
  ["this exact tree", "the final code"],
  ["the candidate tree", "the final code"],
  ["the final tree", "the final code"],
  ["Every surface the change affects with its stale text", "Every page the change makes wrong, with its old text"],
  ["deterministic ", ""],
];
const plain = (words = "") => PLAIN.reduce((text, [from, to]) => text.replaceAll(from, to), words);

const cell = (words = "") => words.replaceAll("|", "\\|");

const checkName = (step) => (typeof step === "string" ? step : (step.use ?? step.component ?? step.id)).replace("ql/check/", "");

function adapt(one) {
  const { factory, prompts, automations } = one;
  const root = ext(factory);
  const checks = [
    ...Object.values(root.checks?.suites ?? {}).flatMap((suite) => suite.steps),
    ...stagesOf(one).flatMap((stage) => ext(stage).checks ?? []),
  ].map(checkName);
  const reviews = Object.keys(root.reviews ?? {});
  const parameters = Object.values(root.parameters ?? {}).filter((parameter) => !parameter.supersededBy && parameter.label);
  return [
    prompts.length > 0 ? `- **What each stage does:** ${code(prompts.map((file) => `stages/${file}`))}` : "",
    checks.length > 0 ? `- **[Checks](../../reference/factory-schema.mdx#blocks-catalog):** ${code([...new Set(checks)])}` : "",
    reviews.length > 0 ? `- **[Reviews](../../reference/factory-schema.mdx#blocks-catalog):** ${code(reviews)}` : "",
    parameters.length > 0 ? `- **Settings for one task:** ${parameters.map((parameter) => parameter.label).join(", ")}` : "",
    automations.length > 0 ? `- **When it starts:** ${code(automations.map(({ id }) => `automations/${id}/automation.md`))}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function page(one) {
  const { name, meta, factory } = one;
  const preview = meta.preview ? `\n<Note>**Preview.** ${meta.preview}</Note>\n` : "";
  return `---
title: ${JSON.stringify(meta.title)}
description: ${JSON.stringify(meta.description)}
mdx:
  format: mdx
---

{/* Written by scripts/blueprint-pages.mjs from factory/blueprints/${name}. Do not edit. */}

import { Flow, Note, NextSteps } from "@site/src/components/kit";

${factory.description ?? meta.description}
${preview}
${picture(one)}

## Start it {#starts}

${startsWith(one)}

## What it asks you {#asks}

${asksYou(one)}

## What you get {#get}

<span id="stages"></span>

${stageTable(one)}

## Make it yours {#adapt}

Copy it into your repository and change what differs for you:

${fence(`qualitylayer factory init my-${name} --template ${name} --mode custom`)}

It lies in \`.qualitylayer/factories/my-${name}/\`. You can also read [its files on GitHub](https://github.com/maxritter/qualitylayer/tree/main/factory/blueprints/${name}).

${adapt(one)}

<NextSteps items={[
  { title: "All blueprints", href: "/docs/factories#blueprints", text: "For features, bugs, security, upkeep and pull requests." },
  { title: "Authoring", href: "/docs/factories/authoring", text: "Change your copy, check it and share it through Git." },
]} />
`;
}

const blueprints = readdirSync(source).sort().map(blueprint);
const unknown = blueprints.filter(({ meta }) => !GROUPS[meta.group]);
if (unknown.length > 0) throw new Error(`blueprint-pages: no group for ${unknown.map(({ name }) => name).join(", ")}`);

const sidebar = Object.entries(GROUPS).map(([group, label]) => ({
  type: "category",
  label,
  items: blueprints.filter(({ meta }) => meta.group === group).map(({ name }) => `factories/blueprints/${name}`),
}));

const wanted = new Map(blueprints.map((one) => [`${pages}${one.name}.mdx`, page(one)]));
wanted.set(list, `${JSON.stringify(sidebar, null, 2)}\n`);

const extra = filesOf(pages).filter((file) => !wanted.has(`${pages}${file}`));
if (process.argv.includes("--check")) {
  const stale = [...wanted].filter(([path, words]) => !existsSync(path) || read(path) !== words).map(([path]) => path);
  if (stale.length + extra.length > 0) {
    console.error(`Blueprint pages differ from factory/blueprints. Run: node scripts/blueprint-pages.mjs\n${[...stale, ...extra].join("\n")}`);
    process.exit(1);
  }
} else {
  mkdirSync(pages, { recursive: true });
  for (const [path, words] of wanted) writeFileSync(path, words);
  if (extra.length > 0) console.warn(`No blueprint for: ${extra.join(", ")}`);
  console.log(`${blueprints.length} blueprint pages`);
}
