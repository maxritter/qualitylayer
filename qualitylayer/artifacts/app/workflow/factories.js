// Written by sources/factories.ts from the shipped factories. Change the script or the factory, not this file.
window.FACTORIES = [
 {
  "name": "Standard",
  "stages": [
   {
    "name": "Plan",
    "surface": "plan",
    "kind": "stop",
    "ask": "Review what will be built, what changes and for whom, and how it works.",
    "rows": [
     "Second opinion"
    ],
    "always": [],
    "back": [
     "Plan"
    ],
    "publishes": false,
    "skips": true,
    "rounds": null
   },
   {
    "name": "Implement",
    "surface": "build",
    "kind": "work",
    "ask": "The built and tested change in the working tree.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Verify",
    "surface": "verify",
    "kind": "stop",
    "ask": "Review what was built, what is different from the Plan and how it was proven.",
    "rows": [
     "Project checks",
     "Secrets",
     "Dependencies",
     "Workflows",
     "Risky code",
     "Code health",
     "State model",
     "Sonar",
     "Security review",
     "Independent review",
     "Second opinion"
    ],
    "always": [],
    "back": [
     "Verify"
    ],
    "publishes": true,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Bugfix",
  "stages": [
   {
    "name": "Reproduce",
    "surface": "stage",
    "kind": "stop",
    "ask": "Review the reproduction and its red output. No code has changed yet.",
    "rows": [],
    "always": [],
    "back": [
     "Reproduce"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Root cause",
    "surface": "plan",
    "kind": "stop",
    "ask": "Review the root cause and the fix.",
    "rows": [],
    "always": [
     "Reproduction",
     "Blast radius map"
    ],
    "back": [
     "Root cause"
    ],
    "publishes": false,
    "skips": true,
    "rounds": null
   },
   {
    "name": "Fix",
    "surface": "build",
    "kind": "work",
    "ask": "A regression test that was red before the fix and is green after it, and the smallest fix.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Verify & PR",
    "surface": "verify",
    "kind": "stop",
    "ask": "Review the fix, the reproduction before and after, and how it was proven.",
    "rows": [
     "Regression test present",
     "Project checks",
     "Secrets",
     "Dependencies",
     "Risky code",
     "API compatibility",
     "Code health",
     "Root-cause review",
     "Security review",
     "Races",
     "Sql"
    ],
    "always": [],
    "back": [
     "Fix"
    ],
    "publishes": true,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Flaky test fix",
  "stages": [
   {
    "name": "Collect Logs & Reproduce",
    "surface": "plan",
    "kind": "stop",
    "ask": "Review the reproduction and the root cause before the fix.",
    "rows": [],
    "always": [],
    "back": [
     "Collect Logs & Reproduce"
    ],
    "publishes": false,
    "skips": true,
    "rounds": null
   },
   {
    "name": "Root-Cause Fix",
    "surface": "build",
    "kind": "work",
    "ask": "The fix, with a test that fails reliably without it.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Soak Proof (5 runs)",
    "surface": "checks",
    "kind": "work",
    "ask": "Five consecutive run results on the candidate tree.",
    "rows": [
     "Repeated test runs",
     "Project checks"
    ],
    "always": [],
    "back": [
     "Root-Cause Fix"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Verify & Draft Fix PR",
    "surface": "verify",
    "kind": "stop",
    "ask": "Review the root cause, the fix and the five green runs.",
    "rows": [
     "Repeated test runs",
     "Project checks",
     "Root-cause review"
    ],
    "always": [],
    "back": [
     "Root-Cause Fix"
    ],
    "publishes": true,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Pull request report",
  "stages": [
   {
    "name": "Triage",
    "surface": "stage",
    "kind": "report",
    "ask": "One line per pull request with what changed and what needs you, in this factory's Runs tab.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Data logic change",
  "stages": [
   {
    "name": "Agree on the Numbers",
    "surface": "plan",
    "kind": "stop",
    "ask": "Are these the right numbers? Review the old and the new rule, the worked examples, who reads this output and what must stay the same. No code has changed yet.",
    "rows": [],
    "always": [
     "Worked examples"
    ],
    "back": [
     "Agree on the Numbers"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Build",
    "surface": "build",
    "kind": "work",
    "ask": "The agreed rows as tests, the changed logic, and compare.json with the rows expected to move and why.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Old Against New",
    "surface": "checks",
    "kind": "work",
    "ask": "Every difference between the old and the new rows on the same input, grouped by its reason.",
    "rows": [
     "Agreed rows as tests",
     "Old against new",
     "Project checks"
    ],
    "always": [],
    "back": [
     "Build"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Verify & PR",
    "surface": "verify",
    "kind": "stop",
    "ask": "May the published numbers move like this? Review old against new, the reason for every difference and the largest changes.",
    "rows": [
     "Agreed rows as tests",
     "Old against new",
     "Project checks",
     "Recalculation",
     "Sql"
    ],
    "always": [],
    "back": [
     "Build"
    ],
    "publishes": true,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Feature delivery",
  "stages": [
   {
    "name": "Plan",
    "surface": "plan",
    "kind": "stop",
    "ask": "Review what will be built, what changes and for whom, and how it works.",
    "rows": [
     "Second opinion"
    ],
    "always": [],
    "back": [
     "Plan"
    ],
    "publishes": false,
    "skips": true,
    "rounds": null
   },
   {
    "name": "Implement",
    "surface": "build",
    "kind": "work",
    "ask": "Built change in the task workspace with passing local checks.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Simplify",
    "surface": "stage",
    "kind": "work",
    "ask": "Diff-scoped cleanup without changing behavior.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Pre-PR Checks",
    "surface": "checks",
    "kind": "work",
    "ask": "Recorded deterministic check results on this exact tree.",
    "rows": [
     "Project checks",
     "Code health",
     "Secrets",
     "Dependencies",
     "Workflows",
     "Risky code",
     "Sonar"
    ],
    "always": [],
    "back": [
     "Implement"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Parallel Reviews",
    "surface": "reviews",
    "kind": "work",
    "ask": "Verified findings with file, line, and disposition.",
    "rows": [
     "Code review",
     "Security review",
     "Adversarial review"
    ],
    "always": [],
    "back": [
     "Implement"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Verify & PR",
    "surface": "verify",
    "kind": "stop",
    "ask": "Review what was built, what is different from the Plan, the review verdicts and how it was proven.",
    "rows": [
     "Project checks",
     "Code health",
     "Secrets",
     "Dependencies",
     "Workflows",
     "Risky code",
     "Sonar",
     "Second opinion"
    ],
    "always": [],
    "back": [
     "Implement"
    ],
    "publishes": true,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Docs and release",
  "stages": [
   {
    "name": "Diff & Surface Audit",
    "surface": "plan",
    "kind": "stop",
    "ask": "Review the surfaces to update and the release note users will read.",
    "rows": [],
    "always": [
     "Release notes preview"
    ],
    "back": [
     "Diff & Surface Audit"
    ],
    "publishes": false,
    "skips": true,
    "rounds": null
   },
   {
    "name": "Update Docs & Changelog",
    "surface": "build",
    "kind": "work",
    "ask": "Updated docs and changelog in the working tree.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Deslop & Link/Build Checks",
    "surface": "reviews",
    "kind": "work",
    "ask": "Copy findings with rewrites, and link and docs-build results.",
    "rows": [
     "Links in the docs",
     "Project checks",
     "Copy review"
    ],
    "always": [],
    "back": [
     "Update Docs & Changelog"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Visual Media Check",
    "surface": "checks",
    "kind": "work",
    "ask": "Fresh screenshots compared with the previous ones, and contrast results for changed styles.",
    "rows": [
     "Contrast",
     "Secrets"
    ],
    "always": [],
    "back": [
     "Update Docs & Changelog"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Human Release Sign-Off",
    "surface": "verify",
    "kind": "stop",
    "ask": "Read the release note, the doc changes and the before and after screenshots.",
    "rows": [
     "Links in the docs",
     "Project checks"
    ],
    "always": [],
    "back": [
     "Update Docs & Changelog"
    ],
    "publishes": true,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Project health check",
  "background": true,
  "stages": [
   {
    "name": "What Changed",
    "surface": "stage",
    "kind": "work",
    "ask": "The commits since the last health check, and the project's own check commands.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Checks & Scans",
    "surface": "checks",
    "kind": "work",
    "ask": "The result of every check and scan.",
    "rows": [
     "Project checks",
     "Secrets",
     "Dependencies",
     "Workflows"
    ],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Report",
    "surface": "stage",
    "kind": "work",
    "ask": "What is broken now, what is new since last time, and what to do first.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Hotfix",
  "stages": [
   {
    "name": "Triage & Plan",
    "surface": "plan",
    "kind": "stop",
    "ask": "Review what breaks, the root cause and the fix.",
    "rows": [],
    "always": [],
    "back": [
     "Triage & Plan"
    ],
    "publishes": false,
    "skips": true,
    "rounds": null
   },
   {
    "name": "Implement",
    "surface": "build",
    "kind": "work",
    "ask": "Minimal targeted fix plus a regression test that fails without the fix.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Pre-PR Checks",
    "surface": "checks",
    "kind": "work",
    "ask": "Recorded deterministic check results for the candidate tree.",
    "rows": [
     "Project checks",
     "Secrets",
     "Dependencies",
     "Risky code",
     "Code health"
    ],
    "always": [],
    "back": [
     "Implement"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Verify & PR",
    "surface": "verify",
    "kind": "stop",
    "ask": "Review the fix, the reproduction before and after, and how it was proven.",
    "rows": [
     "Project checks",
     "Secrets",
     "Dependencies",
     "Risky code",
     "Code health",
     "Code review",
     "Security review"
    ],
    "always": [],
    "back": [
     "Implement"
    ],
    "publishes": true,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Zero-downtime migration",
  "stages": [
   {
    "name": "Schema & Rollback Plan",
    "surface": "plan",
    "kind": "stop",
    "ask": "Sign off the schema change, the deploy order, the backfill budget and the rollback for every step.",
    "rows": [],
    "always": [
     "Migration rollback",
     "Performance budget"
    ],
    "back": [
     "Schema & Rollback Plan"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Dual-Write & Backfill",
    "surface": "build",
    "kind": "work",
    "ask": "Expand migration, dual-write code, a resumable batched backfill and its rollback.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Migration Dry Run & Parity",
    "surface": "checks",
    "kind": "work",
    "ask": "Apply, rollback and re-apply results on a scratch database, and the parity test results.",
    "rows": [
     "Migration dry run",
     "Project checks",
     "Risky code",
     "Code health"
    ],
    "always": [],
    "back": [
     "Dual-Write & Backfill"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Compatibility Review",
    "surface": "reviews",
    "kind": "work",
    "ask": "Verified findings on deploy-order compatibility and data safety.",
    "rows": [
     "Wire and schema compatibility",
     "Data safety"
    ],
    "always": [],
    "back": [
     "Dual-Write & Backfill"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Verify",
    "surface": "verify",
    "kind": "stop",
    "ask": "Review the migration, the dry-run proof, the rollback and the review verdicts.",
    "rows": [
     "Migration dry run",
     "Project checks",
     "Risky code",
     "Code health",
     "Independent review",
     "Second opinion"
    ],
    "always": [],
    "back": [
     "Dual-Write & Backfill"
    ],
    "publishes": true,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Performance fix",
  "stages": [
   {
    "name": "Measure & Try",
    "surface": "plan",
    "kind": "stop",
    "ask": "Pick the fix. Compare the measured fixes with today and the target, and what each one costs.",
    "rows": [],
    "always": [],
    "back": [
     "Measure & Try"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Build",
    "surface": "build",
    "kind": "work",
    "ask": "The fix, a test that its result equals the old one, and compare.json.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Compare",
    "surface": "checks",
    "kind": "work",
    "ask": "The time and the output of the old and the new code on the same workload.",
    "rows": [
     "Old against new",
     "Project checks"
    ],
    "always": [],
    "back": [
     "Build"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Verify & PR",
    "surface": "verify",
    "kind": "stop",
    "ask": "Decide whether the gain is worth the added code. Review old against new on the same workload.",
    "rows": [
     "Old against new",
     "Project checks",
     "Measurement review",
     "Sql"
    ],
    "always": [],
    "back": [
     "Build"
    ],
    "publishes": true,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Pull request review",
  "stages": [
   {
    "name": "Read Diff & Context",
    "surface": "stage",
    "kind": "work",
    "ask": "A review brief with intent, touched areas, risky files and what the reviews must look at.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Scans",
    "surface": "checks",
    "kind": "work",
    "ask": "What the scanners found in the files the pull request changes.",
    "rows": [
     "Secrets",
     "Dependencies",
     "Workflows",
     "Risky code",
     "Links in the docs"
    ],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Reviews",
    "surface": "reviews",
    "kind": "work",
    "ask": "Verified findings with file, line, severity and a concrete failing example.",
    "rows": [
     "Code review",
     "Breaking changes",
     "Performance",
     "Second opinion"
    ],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Draft Inline Findings",
    "surface": "stage",
    "kind": "stop",
    "ask": "Review what the pull request changes, what is wrong with it and each drafted comment. Approve the drafts or say what to change.",
    "rows": [],
    "always": [],
    "back": [
     "Draft Inline Findings"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Quick change",
  "background": true,
  "stages": [
   {
    "name": "Make the Change",
    "surface": "stage",
    "kind": "work",
    "ask": "The change with a test that fails without it, and what was decided on the way.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Checks",
    "surface": "checks",
    "kind": "work",
    "ask": "The project's checks on the change.",
    "rows": [
     "Project checks",
     "Secrets"
    ],
    "always": [],
    "back": [
     "Make the Change"
    ],
    "publishes": false,
    "skips": false,
    "rounds": 3
   },
   {
    "name": "Fresh Review",
    "surface": "reviews",
    "kind": "work",
    "ask": "Verified findings with file, line and severity.",
    "rows": [
     "Code review"
    ],
    "always": [],
    "back": [
     "Make the Change"
    ],
    "publishes": false,
    "skips": false,
    "rounds": 2
   }
  ]
 },
 {
  "name": "Security hardening",
  "stages": [
   {
    "name": "Threat & Trust-Boundary Plan",
    "surface": "plan",
    "kind": "stop",
    "ask": "Review the trust boundaries, each threat and its mitigation.",
    "rows": [],
    "always": [
     "Threat matrix"
    ],
    "back": [
     "Threat & Trust-Boundary Plan"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Implement",
    "surface": "build",
    "kind": "work",
    "ask": "The hardened change with one test per mitigation.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Deterministic Security Suite",
    "surface": "checks",
    "kind": "work",
    "ask": "Recorded scanner and project check results on this exact tree.",
    "rows": [
     "Project checks",
     "Secrets",
     "Dependencies",
     "Workflows",
     "Risky code",
     "Code health"
    ],
    "always": [],
    "back": [
     "Implement"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Security Audit",
    "surface": "reviews",
    "kind": "work",
    "ask": "Verified findings with file, line, severity and disposition.",
    "rows": [
     "Security review",
     "Security review, medium findings block",
     "Security audit",
     "Security audit, medium findings block"
    ],
    "always": [],
    "back": [
     "Implement"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Human Security Sign-Off",
    "surface": "verify",
    "kind": "stop",
    "ask": "Review each threat's mitigation, the proof that it holds, the scan results and the audit verdicts.",
    "rows": [
     "Project checks",
     "Secrets",
     "Dependencies",
     "Workflows",
     "Risky code",
     "Code health",
     "Independent review"
    ],
    "always": [],
    "back": [
     "Implement"
    ],
    "publishes": true,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Version upgrade",
  "stages": [
   {
    "name": "Try the New Version",
    "surface": "plan",
    "kind": "stop",
    "ask": "Decide whether this upgrade is worth it and which changed results are acceptable. No code has changed yet.",
    "rows": [],
    "always": [],
    "back": [
     "Try the New Version"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Upgrade",
    "surface": "build",
    "kind": "work",
    "ask": "The new version and lockfile, the code it needed, and compare.json.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Old Against New",
    "surface": "checks",
    "kind": "work",
    "ask": "The same inputs on the old and the new code, and every difference between them.",
    "rows": [
     "Old against new",
     "Project checks",
     "Dependencies",
     "API compatibility"
    ],
    "always": [],
    "back": [
     "Upgrade"
    ],
    "publishes": false,
    "skips": false,
    "rounds": null
   },
   {
    "name": "Verify & PR",
    "surface": "verify",
    "kind": "stop",
    "ask": "Review the upgraded code, every result that differs from before, and how to go back.",
    "rows": [
     "Old against new",
     "Project checks",
     "Dependencies",
     "API compatibility",
     "Upgrade review"
    ],
    "always": [],
    "back": [
     "Upgrade"
    ],
    "publishes": true,
    "skips": false,
    "rounds": null
   }
  ]
 },
 {
  "name": "Pull request watcher",
  "stages": [
   {
    "name": "Triage",
    "surface": "stage",
    "kind": "report",
    "ask": "One line per pull request with what changed and what needs you, in this factory's Runs tab.",
    "rows": [],
    "always": [],
    "back": [],
    "publishes": false,
    "skips": false,
    "rounds": null
   }
  ]
 }
]
