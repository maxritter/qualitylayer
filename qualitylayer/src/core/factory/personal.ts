// Where a factory's files lie: in the repository's `.qualitylayer/factories/<name>/`, or in the
// person's own `~/.qualitylayer/factories/<name>/`, which every repository can use. What the
// repository has under the same name wins. A personal factory keeps its `local/` components in its
// own `components/` folder, so no repository can put one of its own in their place.

import type { Ctx } from "../../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
  type ComponentScope,
  FACTORIES_REPO_DIR,
  type FactoryDraftPayload,
  type FactoryGitVisibility,
  PERSONAL_FACTORIES_DIR,
} from "../../factory-contracts.ts"
import { type RawTreeFile, readRepoFolder } from "./components/digest.ts"
import { HOME } from "./personal-dir.ts"

/** What Git makes of a personal factory: it lies in no repository. */
export const NOT_IN_GIT: FactoryGitVisibility = {
  overall: "not-a-repo",
  files: [],
  runtimeFilesStillIgnored: true,
}

/** A folder QualityLayer reads and writes: `dir` inside `root`, and `relDir` as people read it. */
export type OwnFolder = { root: string; dir: string; relDir: string }

const inHome = (ctx: Pick<Ctx, "home">, relDir: string): OwnFolder => ({
  root: ctx.home,
  dir: relDir.slice(HOME.length),
  relDir,
})

export const personalFolder = (ctx: Pick<Ctx, "home">, name: string): OwnFolder =>
  inHome(ctx, `${PERSONAL_FACTORIES_DIR}/${name}`)

export const repositoryFolder = (root: string, name: string): OwnFolder => {
  const dir = `${FACTORIES_REPO_DIR}/${name}`
  return { root, dir, relDir: dir }
}

/** Where the `local/` components lie: the personal factory's, or without one the repository's. */
export const componentsFolder = (
  ctx: Pick<Ctx, "home">,
  checkoutRoot: string,
  personal: ComponentScope["personal"],
): OwnFolder =>
  personal === undefined
    ? { root: checkoutRoot, dir: COMPONENTS_REPO_DIR, relDir: COMPONENTS_REPO_DIR }
    : inHome(ctx, `${HOME}${personal}/components`)

export type FactoryFolder = OwnFolder & {
  files: Record<string, RawTreeFile>
  /** Links found instead of files, as people read their path: none of them was read. */
  links: string[]
}

/** The folder's files; null while it holds no factory. */
export async function readFactoryFolder(
  ctx: Ctx,
  folder: OwnFolder,
): Promise<FactoryFolder | null> {
  const { files, symlinks } = await readRepoFolder(ctx, folder.root, folder.dir)
  if (!files["factory.yaml"] && symlinks.length === 0) return null
  const shown = folder.relDir.slice(0, folder.relDir.length - folder.dir.length)
  return { ...folder, files, links: symlinks.map((link) => `${shown}${link}`) }
}

/**
 * Where the files of a draft go: a new factory, which stands on no digest, to the repository, and a
 * change to the factory that is there.
 */
export async function draftedFolder(
  ctx: Ctx,
  checkoutRoot: string,
  { ref, baseTreeDigest }: Pick<FactoryDraftPayload, "ref" | "baseTreeDigest">,
): Promise<OwnFolder & Partial<FactoryFolder>> {
  const name = ref.factoryId.replace(/^local\//, "")
  const own = repositoryFolder(checkoutRoot, name)
  const found =
    baseTreeDigest === ""
      ? await readFactoryFolder(ctx, own)
      : await findFactoryFolder(ctx, checkoutRoot, name)
  return found ?? own
}

/** The factory of this name a checkout sees; null when neither place has it. */
export async function findFactoryFolder(
  ctx: Ctx,
  checkoutRoot: string,
  name: string,
): Promise<FactoryFolder | null> {
  return (
    (await readFactoryFolder(ctx, repositoryFolder(checkoutRoot, name))) ??
    readFactoryFolder(ctx, personalFolder(ctx, name))
  )
}
