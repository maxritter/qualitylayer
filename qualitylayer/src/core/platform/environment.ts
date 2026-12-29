export type Env = {
  get(name: string): string | undefined
  cwd(): string
  /** In a round's copy of the repository: a command, with the checkout's full path as the copy's. */
  command?(line: string): string
}
