---
displayName: Watch pull requests
enabled: true
stage: triage
triggers:
  - provider: schedule
    event: cron_fired
    schedule:
      name: pr-poll
      cron: "*/5 * * * *"
x-qualitylayer:
  enabledLocally: false
  events:
    via: polling
    interval: 5m
  missed: coalesce
  overlap: skip
  pullRequests: authored-by-me
  dedupe:
    key: [forge, repository, pull-request, event, head]
    against: [standard-pr-watch, claude-scheduled-tasks]
  task: link-existing
  grants: [task.wake, pr.update, pr.reply, pr.review, pr.merge-own, worktree.cleanup]
  cleanup:
    worktrees: { when: merged, requireClean: true, requireOwned: true, requireInactive: true }
---

Poll open pull requests using the local forge CLI and invoke Triage only when a new failure, review comment, review request, or merge occurred since the last cursor.
