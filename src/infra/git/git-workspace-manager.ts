import { createHash, randomBytes } from "node:crypto"
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { basename, dirname, join, sep } from "node:path"
import { inject, injectable } from "tsyringe"
import { AppError } from "@/core/errors/app-error"
import {
  Workspace,
  WorkspaceDiff,
  WorkspaceManager,
} from "@/domain/proposal/application/gateways/workspace-manager"
import { proposalErrorCodes } from "@/domain/proposal/application/proposal-error-codes"
import { runGit } from "./run-git"

const sha256 = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex")

/** Only [a-z0-9-], no accents, up to 40 chars. A slug that ends up empty is refused. */
function sanitizeSlug(slug: string): string {
  const clean = slug
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "")
  if (!clean) {
    throw new AppError(
      "Invalid slug: no allowed character left.",
      proposalErrorCodes.invalidSlug,
    )
  }

  return clean
}

/** Strips credentials from the URL: for http(s) any user[:password]@; for other schemes only user:password@. */
function stripCredentials(url: string): string {
  return url
    .replace(/^(https?:\/\/)[^/@]*@/i, "$1")
    .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@:]+:[^/@]*@/i, "$1")
}

// The .git/config fingerprint lives OUTSIDE the clone, in <workspacesDirectory>/.integrity/<id>.json.
const integrityFile = (directory: string) =>
  join(dirname(directory), ".integrity", `${basename(directory)}.json`)

function writeFingerprint(directory: string): void {
  const file = integrityFile(directory)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(
    file,
    JSON.stringify({
      config: sha256(readFileSync(join(directory, ".git", "config"))),
    }),
  )
}

const integrityError = (message: string) =>
  new AppError(message, proposalErrorCodes.workspaceIntegrityFailed)

const refused = (message: string) =>
  new AppError(message, proposalErrorCodes.workspacePathRefused)

const dangerousAttribute = /(^|\s)(filter|diff|merge)=/m

function listGitattributes(directory: string, found: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === ".git") continue
    if (entry.isDirectory())
      listGitattributes(join(directory, entry.name), found)
    else if (entry.name === ".gitattributes")
      found.push(join(directory, entry.name))
  }

  return found
}

@injectable()
export class GitWorkspaceManager implements WorkspaceManager {
  constructor(
    @inject("WorkspacesDir") private readonly workspacesDirectory: string,
    @inject(
      "RepoPath",
    ) /** Empty when REPO_PATH is not set (fix mode unavailable). */
    private readonly repoPath: string,
  ) {}

  async create(slug: string): Promise<Workspace> {
    if (!this.repoPath) {
      throw new AppError(
        "No repository configured (REPO_PATH).",
        proposalErrorCodes.repositoryNotConfigured,
      )
    }
    const clean = sanitizeSlug(slug)
    const id = randomBytes(6).toString("hex")
    const branch = `oncall/${clean}-${randomBytes(3).toString("hex")}`
    mkdirSync(this.workspacesDirectory, { recursive: true })
    const directory = join(this.workspacesDirectory, id)

    const baseSha = (await runGit(this.repoPath, ["rev-parse", "HEAD"])).trim()
    await runGit(this.workspacesDirectory, [
      "clone",
      "--quiet",
      "--no-hardlinks",
      this.repoPath,
      directory,
    ])
    await runGit(directory, ["checkout", "--quiet", "-b", branch, baseSha])

    // The clone's origin points at the local repo; swap it for the real origin URL (no credentials).
    const url = await runGit(this.repoPath, [
      "remote",
      "get-url",
      "origin",
    ]).then(
      (output) => output.trim(),
      () => "",
    )
    if (url) {
      await runGit(directory, [
        "remote",
        "set-url",
        "origin",
        stripCredentials(url),
      ])
    } else {
      await runGit(directory, ["remote", "remove", "origin"])
    }

    writeFingerprint(directory)

    return { id, directory, branch, baseSha }
  }

  // Rules (any violation throws):
  //  1. .git is a real directory and .git/config has the hash recorded at creation;
  //  2. .git/hooks may only hold *.sample files (inert to git, even if executable);
  //  3. .git/info/attributes and every .gitattributes in the tree must not have filter=, diff= or merge=.
  verifyIntegrity(directory: string): void {
    const git = join(directory, ".git")
    if (!lstatSync(git).isDirectory()) {
      throw integrityError("Integrity: .git is not a regular directory.")
    }

    const expected = JSON.parse(
      readFileSync(integrityFile(directory), "utf8"),
    ).config
    if (sha256(readFileSync(join(git, "config"))) !== expected) {
      throw integrityError(
        "Integrity: .git/config was changed after the clone was created.",
      )
    }

    for (const name of readdirSync(join(git, "hooks"))) {
      if (!name.endsWith(".sample")) {
        throw integrityError(
          `Integrity: suspicious hook in .git/hooks/${name}.`,
        )
      }
    }

    for (const file of [
      join(git, "info", "attributes"),
      ...listGitattributes(directory),
    ]) {
      let text = ""
      try {
        text = readFileSync(file, "utf8")
      } catch {
        continue
      }
      if (dangerousAttribute.test(text)) {
        throw integrityError(
          `Integrity: attributes with filter/diff/merge in ${file}.`,
        )
      }
    }
  }

  /** Diff of the agent's work against baseSha. The hash covers exactly the text shown to the owner. */
  async getDiff(directory: string, baseSha: string): Promise<WorkspaceDiff> {
    this.verifyIntegrity(directory)
    await runGit(directory, ["add", "-A"])
    const diff = await runGit(directory, [
      "diff",
      "--cached",
      "--binary",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      "--no-renames",
      baseSha,
    ])
    const names = await runGit(directory, [
      "diff",
      "--cached",
      "--name-only",
      "-z",
      "--no-renames",
      baseSha,
    ])

    return {
      diff,
      hash: sha256(diff),
      files: names.split("\0").filter(Boolean),
    }
  }

  /** Commits what is in the clone with a fixed identity and no hooks. Returns the sha. */
  async commit(directory: string, message: string): Promise<string> {
    this.verifyIntegrity(directory)
    await runGit(directory, ["add", "-A"])
    await runGit(directory, [
      "-c",
      "user.name=oncall-agent",
      "-c",
      "user.email=oncall-agent@localhost",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--no-verify",
      "-m",
      message,
    ])

    return this.getHead(directory)
  }

  async getHead(directory: string): Promise<string> {
    return (await runGit(directory, ["rev-parse", "HEAD"])).trim()
  }

  exists(directory: string): boolean {
    return existsSync(directory)
  }

  /** Deletes the clone only if, with real paths, it is strictly inside the workspaces dir. */
  remove(directory: string): void {
    if (directory.split(/[\\/]/).includes("..")) {
      throw refused("Refused: path contains '..'.")
    }
    const root = realpathSync(this.workspacesDirectory)
    const target = realpathSync(directory)
    if (!target.startsWith(root + sep)) {
      throw refused("Refused: the clone is outside the workspaces directory.")
    }
    rmSync(target, { recursive: true, force: true })
    rmSync(integrityFile(join(root, basename(target))), { force: true })
  }
}
