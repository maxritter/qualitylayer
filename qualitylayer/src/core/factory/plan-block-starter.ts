// The starter files of a new Plan block: Tier 1 drawn from a render tree, Tier 2 with its own view.

export type StarterFile = { relPath: string; content: string }

export function scaffoldTier1PlanBlock(name: string, title: string): StarterFile[] {
  const componentYaml = [
    `protocol: 1`,
    `kind: plan-block`,
    `name: ${name}`,
    `version: 1.0.0`,
    `title: ${title}`,
    `description: Structured Plan section for ${title.toLowerCase()}.`,
    `icon: layout-list`,
    `license: Apache-2.0`,
    `compat:`,
    `  ofs: "0.2.0"`,
    `  qlProfile: 1`,
    `planBlock:`,
    `  after: approach`,
    `  hint: Fill in the ${title.toLowerCase()} JSON fence matching data.schema.json.`,
    `data:`,
    `  source: fence`,
    `render:`,
    `  tier: 1`,
    `  tree:`,
    `    - as: text`,
    `      from: /summary`,
    `    - as: table`,
    `      from: /items`,
    `      rowId: name`,
    `      columns:`,
    `        - { label: Item, field: name, format: code }`,
    `        - { label: Status, field: status, format: state }`,
    `        - { label: Owner, field: owner }`,
    ``,
  ].join("\n")

  const schemaJson = `${JSON.stringify(
    {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      required: ["summary", "items"],
      additionalProperties: false,
      properties: {
        summary: { type: "string", minLength: 1, maxLength: 600 },
        items: {
          type: "array",
          minItems: 1,
          maxItems: 32,
          items: {
            type: "object",
            required: ["name", "status", "owner"],
            additionalProperties: false,
            properties: {
              name: { type: "string", minLength: 1, maxLength: 120 },
              status: { type: "string", minLength: 1, maxLength: 40 },
              owner: { type: "string", minLength: 1, maxLength: 80 },
            },
          },
        },
      },
    },
    null,
    2,
  )}\n`

  const exampleJson = `${JSON.stringify(
    {
      summary: `Key ${title.toLowerCase()} details for this change.`,
      items: [{ name: "primary-contract", status: "ready", owner: "platform" }],
    },
    null,
    2,
  )}\n`

  const promptMd = `# ${title}\n\nProvide a concise \`ql-data\` JSON fence summarizing the ${title.toLowerCase()} items affected by this task.\n`

  return [
    { relPath: "component.yaml", content: componentYaml },
    { relPath: "data.schema.json", content: schemaJson },
    { relPath: "example.json", content: exampleJson },
    { relPath: "prompt.md", content: promptMd },
  ]
}

export function scaffoldTier2PlanBlock(name: string, title: string): StarterFile[] {
  const base = scaffoldTier1PlanBlock(name, title)
  const componentYaml = [
    `protocol: 1`,
    `kind: plan-block`,
    `name: ${name}`,
    `version: 1.0.0`,
    `title: ${title}`,
    `description: Interactive Tier 2 Plan block for ${title.toLowerCase()} with static Tier 1 fallback.`,
    `icon: sparkles`,
    `license: Apache-2.0`,
    `compat:`,
    `  ofs: "0.2.0"`,
    `  qlProfile: 1`,
    `planBlock:`,
    `  after: approach`,
    `  hint: Fill in the ${title.toLowerCase()} JSON fence matching data.schema.json.`,
    `data:`,
    `  source: fence`,
    `render:`,
    `  tier: 2`,
    `  height:`,
    `    initial: 240`,
    `    max: 1200`,
    `  intents:`,
    `    - select-item`,
    `  fallback:`,
    `    - as: text`,
    `      from: /summary`,
    `    - as: table`,
    `      from: /items`,
    `      rowId: name`,
    `      columns:`,
    `        - { label: Item, field: name, format: code }`,
    `        - { label: Status, field: status, format: state }`,
    `        - { label: Owner, field: owner }`,
    ``,
  ].join("\n")

  const viewHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; padding: 12px; font-family: var(--ql-font-sans, system-ui, sans-serif); color: var(--ql-fg, #111827); background: var(--ql-bg, #ffffff); }
    .card { border: 1px solid var(--ql-border, #e5e7eb); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; cursor: pointer; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script>
    const root = document.getElementById("root")
    window.ql.onState((state) => {
      const items = (state && state.data && state.data.items) || []
      root.textContent = ""
      for (const item of items) {
        const el = document.createElement("div")
        el.className = "card"
        el.textContent = item.name + " · " + item.status + " (" + item.owner + ")"
        el.addEventListener("click", () => window.ql.selectItem(item.name))
        root.appendChild(el)
      }
    })
  </script>
</body>
</html>
`
  return [
    { relPath: "component.yaml", content: componentYaml },
    ...base.filter((f) => f.relPath !== "component.yaml"),
    { relPath: "view.html", content: viewHtml },
  ]
}
