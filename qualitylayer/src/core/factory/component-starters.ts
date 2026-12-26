// The starter files of a new check, review or stage component.
import {
  type StarterFile,
  scaffoldTier1PlanBlock,
  scaffoldTier2PlanBlock,
} from "./plan-block-starter.ts"
import { editYamlPreservingCst } from "./yaml-cst.ts"

export function scaffoldCheckComponent(name: string, title: string): StarterFile[] {
  const componentYaml = [
    `protocol: 1`,
    `kind: check`,
    `name: ${name}`,
    `version: 1.0.0`,
    `title: ${title}`,
    `description: Deterministic 0-token check emitting ql-check-result/v1 JSON.`,
    `icon: shield-check`,
    `license: Apache-2.0`,
    `compat:`,
    `  ofs: "0.2.0"`,
    `  qlProfile: 1`,
    `check:`,
    `  run: sh {component}/run.sh {worktree}`,
    `  timeout: 60s`,
    `  result:`,
    `    format: ql-check-result/v1`,
    `    defaultClassification: unambiguous`,
    `    failOn: high`,
    ``,
  ].join("\n")

  const runSh = `#!/bin/sh
set -eu
cat <<'EOF'
{"format":"ql-check-result/v1","status":"passed","summary":"${title} passed.","durationMs":10,"findings":[]}
EOF
`
  const exampleResult = `${JSON.stringify(
    {
      format: "ql-check-result/v1",
      status: "passed",
      summary: `${title} passed with 0 findings.`,
      durationMs: 12,
      findings: [],
    },
    null,
    2,
  )}\n`

  return [
    { relPath: "component.yaml", content: componentYaml },
    { relPath: "run.sh", content: runSh },
    { relPath: "example-result.json", content: exampleResult },
  ]
}

export function scaffoldReviewComponent(name: string, title: string): StarterFile[] {
  const componentYaml = [
    `protocol: 1`,
    `kind: review`,
    `name: ${name}`,
    `version: 1.0.0`,
    `title: ${title}`,
    `description: Independent read-only review component for ${title.toLowerCase()}.`,
    `icon: search-check`,
    `license: Apache-2.0`,
    `compat:`,
    `  ofs: "0.2.0"`,
    `  qlProfile: 1`,
    `review:`,
    `  mode: agent`,
    `  point: change`,
    `  isolation: auto`,
    `  familyConstraint: any`,
    `  blocking: [critical, high]`,
    ``,
  ].join("\n")
  const briefMd = `# ${title}\n\nReview the candidate diff independently. Report only verified findings with file, line, severity, and concrete failing example.\n`
  return [
    { relPath: "component.yaml", content: componentYaml },
    { relPath: "brief.md", content: briefMd },
  ]
}

export function scaffoldStageComponent(name: string, title: string, tier: 1 | 2): StarterFile[] {
  const planFiles =
    tier === 2 ? scaffoldTier2PlanBlock(name, title) : scaffoldTier1PlanBlock(name, title)
  const baseComponentYaml = planFiles.find((f) => f.relPath === "component.yaml")?.content ?? ""
  const componentYaml = editYamlPreservingCst(baseComponentYaml, (doc) => {
    doc.set("kind", "stage")
    doc.delete("planBlock")
    doc.setIn(["data", "source"], "file")
  })
  const stageYaml = [
    `displayName: ${title}`,
    `description: Custom stage component for ${title.toLowerCase()}.`,
    `outputs: Structured stage artifact written to data/${name}.json.`,
    `x-qualitylayer:`,
    `  surface: stage`,
    `  icon: layers`,
    `  questions: "off"`,
    `  memory: read-only`,
    ``,
  ].join("\n")
  return [
    { relPath: "component.yaml", content: componentYaml },
    { relPath: "stage.yaml", content: stageYaml },
    ...planFiles.filter((f) => f.relPath !== "component.yaml"),
  ]
}
