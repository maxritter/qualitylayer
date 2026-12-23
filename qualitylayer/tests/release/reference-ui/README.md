# taskboard

A one-page task list. `bun run start` serves it on the loopback URL it prints (default port 3100).
`bun test` runs the tests. The page reads its tasks from `src/data.ts` and
renders them with `src/view.ts`; the styles and their design tokens live in
`public/styles.css`.
