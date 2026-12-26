// The building blocks the demo's factories use: Qlty's check and the repositories' own.

import type { ComponentBrowserApi, ComponentDescriptor } from "../../factory-contracts.ts"
import { DEMO_TREE_DIGEST, REPOS } from "./factory-catalog.ts"

const DEMO_COMPONENTS: readonly ComponentDescriptor[] = [
  {
    ref: "ql/check/qlty",
    origin: "builtin",
    kind: "check",
    name: "qlty",
    version: "1.0.0",
    title: "Qlty maintainability",
    description: "0-token complexity and smell check on changed files.",
    license: "Apache-2.0",
    relDir: "checks/qlty",
    digest: "sha256:qlty",
    capabilities: ["commands"],
    trust: "builtin",
    params: {},
    usedBy: ["acme-delivery"],
    gitShareState: "committed",
    valid: true,
    diagnostics: [],
  },
]

export const demoComponentsApi: ComponentBrowserApi = {
  list: async () => ({
    components: [
      ...DEMO_COMPONENTS,
      ...Object.values(REPOS.components).map(({ descriptor }) => descriptor),
    ],
    catalogDigest: DEMO_TREE_DIGEST,
  }),
  get: async (_scope, ref) =>
    REPOS.components[ref] ?? {
      descriptor: DEMO_COMPONENTS[0] as ComponentDescriptor,
      files: ["component.yaml"],
      example: { status: "passed", summary: "0 issues", findings: [] },
    },
  validateDraft: async () => ({ valid: true, diagnostics: [] }),
  componentView: async () => ({ html: "", client: "", viewDigest: DEMO_TREE_DIGEST }),
  preview: async (_scope, ref) => ({
    ...(REPOS.components[ref]?.view ?? {
      component: ref,
      componentDigest: DEMO_TREE_DIGEST,
      title: "Qlty maintainability",
      render: { tier: 1, tree: [] },
      data: { status: "passed", summary: "0 issues" },
      fallbackMarkdown: "Qlty maintainability: 0 issues",
      readOnly: true,
    }),
    diagnostics: [],
  }),
  grants: async () => ({ epoch: 0, grants: [] }),
  prepareConsent: async () => ({
    challenge: "demo",
    digest: DEMO_TREE_DIGEST,
    summary: "Demo preview only",
    expiresAt: Date.now() + 60_000,
  }),
  confirmConsent: async () => {
    throw new Error("Consent grants are disabled in the interactive demo.")
  },
  revokeGrant: async () => ({ epoch: 0 }),
}
