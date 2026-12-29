export type Env = {
  get(name: string): string | undefined
  cwd(): string
  /**
   * In a round's copy of the repository: the words a command is started with, where the checkout's full
   * path means the copy. With `shell`, the last word is what a shell reads.
   */
  command?(words: readonly string[], shell: boolean): string[]
}
