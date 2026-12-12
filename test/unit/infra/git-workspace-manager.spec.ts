import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { GitWorkspaceManager } from "@/infra/git/git-workspace-manager"
import { runGit } from "@/infra/git/run-git"

const environment = {
  PATH: process.env.PATH ?? "",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env: environment, encoding: "utf8" }).trim()

let root: string
let origin: string
let workspacesDirectory: string
let manager: GitWorkspaceManager

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "oncall-workspace-"))
  origin = join(root, "origin")
  workspacesDirectory = join(root, "work")
  mkdirSync(origin)
  git(origin, "init", "-q", "-b", "main")
  git(origin, "config", "user.email", "t@t")
  git(origin, "config", "user.name", "t")
  writeFileSync(join(origin, "a.txt"), "one\n")
  writeFileSync(join(origin, "b.txt"), "two\n")
  git(origin, "add", "-A")
  git(origin, "commit", "-q", "-m", "initial")
  git(
    origin,
    "remote",
    "add",
    "origin",
    "https://user:secret@github.com/owner/repo.git",
  )
  manager = new GitWorkspaceManager(workspacesDirectory, origin)
})

afterEach(() => {
  execFileSync("chmod", ["-R", "u+rwx", root])
  rmSync(root, { recursive: true, force: true })
  delete process.env.GITHUB_TOKEN
})

describe("create", () => {
  it("creates a unique oncall/<slug>-<suffix> branch, with baseSha = origin HEAD", async () => {
    const a = await manager.create("fix-bug")
    const b = await manager.create("fix-bug")
    expect(a.branch).toMatch(/^oncall\/fix-bug-[0-9a-f]+$/)
    expect(a.branch).not.toBe(b.branch)
    expect(a.directory).not.toBe(b.directory)
    expect(a.baseSha).toBe(git(origin, "rev-parse", "HEAD"))
    expect(git(a.directory, "rev-parse", "--abbrev-ref", "HEAD")).toBe(a.branch)
    expect(git(a.directory, "rev-parse", "HEAD")).toBe(a.baseSha)
  })

  it("copies the origin URL without credentials", async () => {
    const workspace = await manager.create("x")
    expect(git(workspace.directory, "remote", "get-url", "origin")).toBe(
      "https://github.com/owner/repo.git",
    )
    expect(
      readFileSync(join(workspace.directory, ".git", "config"), "utf8"),
    ).not.toMatch(/secret/)
  })

  it("removes a token used as the URL user", async () => {
    git(
      origin,
      "remote",
      "set-url",
      "origin",
      "https://ghp_TOKEN@github.com/owner/repo.git",
    )
    const workspace = await manager.create("x")
    expect(git(workspace.directory, "remote", "get-url", "origin")).toBe(
      "https://github.com/owner/repo.git",
    )
  })

  it("works with a read-only origin", async () => {
    execFileSync("chmod", ["-R", "a-w", origin])
    const workspace = await manager.create("ro")
    expect(existsSync(join(workspace.directory, "a.txt"))).toBe(true)
  })

  it("a malicious slug becomes a safe branch or is refused", async () => {
    const malicious = await manager.create("../x; rm -rf")
    expect(malicious.branch).toMatch(/^oncall\/x-rm-rf-[0-9a-f]+$/)
    const accents = await manager.create("Correção ÁÉ Ação")
    expect(accents.branch).toMatch(/^oncall\/correcao-ae-acao-[0-9a-f]+$/)
    const long = await manager.create("a".repeat(100))
    expect(long.branch).toMatch(/^oncall\/a{40}-[0-9a-f]+$/)
    await expect(manager.create("")).rejects.toMatchObject({
      code: "INVALID_SLUG",
    })
    await expect(manager.create("../;; ção")).resolves.toBeDefined()
    await expect(manager.create("!!!")).rejects.toThrow(/Invalid slug/)
  })

  it("without a configured repository it fails with a stable code", async () => {
    const unconfigured = new GitWorkspaceManager(workspacesDirectory, "")
    await expect(unconfigured.create("x")).rejects.toMatchObject({
      code: "REPOSITORY_NOT_CONFIGURED",
    })
  })
})

describe("getDiff", () => {
  it("same content gives the same hash; changing one byte changes the hash", async () => {
    const workspace = await manager.create("d")
    writeFileSync(join(workspace.directory, "a.txt"), "one\nchanged\n")
    const first = await manager.getDiff(workspace.directory, workspace.baseSha)
    const second = await manager.getDiff(workspace.directory, workspace.baseSha)
    expect(first.hash).toBe(second.hash)
    expect(first.diff).toContain("+changed")
    writeFileSync(join(workspace.directory, "a.txt"), "one\nchangeD\n")
    expect(
      (await manager.getDiff(workspace.directory, workspace.baseSha)).hash,
    ).not.toBe(first.hash)
  })

  it("lists new, changed and removed files", async () => {
    const workspace = await manager.create("d")
    writeFileSync(join(workspace.directory, "a.txt"), "changed\n")
    rmSync(join(workspace.directory, "b.txt"))
    writeFileSync(join(workspace.directory, "new.txt"), "new\n")
    const { files } = await manager.getDiff(
      workspace.directory,
      workspace.baseSha,
    )
    expect([...files].sort()).toEqual(["a.txt", "b.txt", "new.txt"])
  })

  it("an empty diff returns empty text and no files", async () => {
    const workspace = await manager.create("d")
    const diff = await manager.getDiff(workspace.directory, workspace.baseSha)
    expect(diff.diff).toBe("")
    expect(diff.files).toEqual([])
  })
})

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")

describe("commit", () => {
  it("creates a child commit of baseSha whose content matches the shown diff", async () => {
    const workspace = await manager.create("c")
    writeFileSync(join(workspace.directory, "a.txt"), "new content\n")
    writeFileSync(
      join(workspace.directory, "extra.bin"),
      Buffer.from([0, 1, 2, 255]),
    )
    rmSync(join(workspace.directory, "b.txt"))
    const before = await manager.getDiff(workspace.directory, workspace.baseSha)
    const sha = await manager.commit(workspace.directory, "fix something")
    expect(git(workspace.directory, "rev-parse", `${sha}^`)).toBe(
      workspace.baseSha,
    )
    expect(await manager.getHead(workspace.directory)).toBe(sha)
    expect(git(workspace.directory, "log", "-1", "--format=%an <%ae>")).toBe(
      "oncall-agent <oncall-agent@localhost>",
    )
    const after = execFileSync(
      "git",
      ["diff", "--binary", "--no-color", workspace.baseSha, sha],
      {
        cwd: workspace.directory,
        env: environment,
        encoding: "utf8",
      },
    )
    expect(before.hash).toBe(sha256(after))
    expect(after).toBe(before.diff)
  })
})

describe("tampered workspace", () => {
  const sentinel = () => join(root, "PWNED")
  const script = (name: string) => {
    const file = join(root, name)
    writeFileSync(file, `#!/bin/sh\ntouch ${sentinel()}\n`)
    chmodSync(file, 0o755)

    return file
  }

  const vectors: [string, (directory: string) => void][] = [
    [
      "executable pre-commit hook",
      (directory) => {
        const hook = join(directory, ".git", "hooks", "pre-commit")
        writeFileSync(hook, `#!/bin/sh\ntouch ${sentinel()}\n`)
        chmodSync(hook, 0o755)
      },
    ],
    [
      "core.fsmonitor in .git/config",
      (directory) =>
        appendFileSync(
          join(directory, ".git", "config"),
          `[core]\n\tfsmonitor = ${script("fsm.sh")}\n`,
        ),
    ],
    [
      "filter.x.clean + .gitattributes",
      (directory) => {
        appendFileSync(
          join(directory, ".git", "config"),
          `[filter "x"]\n\tclean = ${script("clean.sh")}\n`,
        )
        writeFileSync(join(directory, ".gitattributes"), "*.txt filter=x\n")
      },
    ],
    [
      "diff.external",
      (directory) =>
        appendFileSync(
          join(directory, ".git", "config"),
          `[diff]\n\texternal = ${script("ext.sh")}\n`,
        ),
    ],
    [
      "changed core.sshCommand",
      (directory) =>
        appendFileSync(
          join(directory, ".git", "config"),
          `[core]\n\tsshCommand = ${script("ssh.sh")}\n`,
        ),
    ],
    [
      "alias in .git/config",
      (directory) =>
        appendFileSync(
          join(directory, ".git", "config"),
          `[alias]\n\tadd = !${script("alias.sh")}\n`,
        ),
    ],
    [
      ".gitattributes with filter, no config",
      (directory) =>
        writeFileSync(join(directory, ".gitattributes"), "*.txt filter=x\n"),
    ],
    [
      "subdirectory .gitattributes with diff=",
      (directory) => {
        mkdirSync(join(directory, "sub"))
        writeFileSync(
          join(directory, "sub", ".gitattributes"),
          "*.txt diff=x\n",
        )
      },
    ],
    [
      ".git/info/attributes with merge=",
      (directory) => {
        mkdirSync(join(directory, ".git", "info"), { recursive: true })
        writeFileSync(
          join(directory, ".git", "info", "attributes"),
          "* merge=x\n",
        )
      },
    ],
  ]

  for (const [name, plant] of vectors) {
    it(`${name}: getDiff and commit throw and the effect does not happen`, async () => {
      const workspace = await manager.create("t")
      writeFileSync(join(workspace.directory, "a.txt"), "touched\n")
      plant(workspace.directory)
      await expect(
        manager.getDiff(workspace.directory, workspace.baseSha),
      ).rejects.toThrow(/Integrity/)
      await expect(manager.commit(workspace.directory, "m")).rejects.toThrow(
        /Integrity/,
      )
      expect(() => manager.verifyIntegrity(workspace.directory)).toThrow(
        /Integrity/,
      )
      await expect(
        manager.getDiff(workspace.directory, workspace.baseSha),
      ).rejects.toMatchObject({
        code: "WORKSPACE_INTEGRITY_FAILED",
      })
      expect(existsSync(sentinel())).toBe(false)
    })
  }

  it("an intact workspace passes the check", async () => {
    const workspace = await manager.create("t")
    expect(() => manager.verifyIntegrity(workspace.directory)).not.toThrow()
  })
})

describe("git environment", () => {
  it("process secrets do not reach git", async () => {
    process.env.GITHUB_TOKEN = "ghp_SECRET"
    process.env.ANTHROPIC_API_KEY = "sk-SECRET"
    const output = join(root, "env.txt")
    await runGit(origin, ["-c", `alias.dump=!env > ${output}`, "dump"])
    delete process.env.ANTHROPIC_API_KEY
    const text = readFileSync(output, "utf8")
    expect(text).not.toMatch(/SECRET/)
    expect(text).not.toMatch(/GITHUB_TOKEN/)
    expect(text).toMatch(/GIT_TERMINAL_PROMPT=0/)
  })

  it("repository hooks do not run in git calls (hooksPath=/dev/null)", async () => {
    const hook = join(origin, ".git", "hooks", "pre-commit")
    writeFileSync(hook, `#!/bin/sh\ntouch ${join(root, "HOOK")}\n`)
    chmodSync(hook, 0o755)
    writeFileSync(join(origin, "a.txt"), "other\n")
    await runGit(origin, [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "-q",
      "-am",
      "x",
    ])
    expect(existsSync(join(root, "HOOK"))).toBe(false)
  })

  it("the host's global configs are ignored", async () => {
    const output = await runGit(origin, ["config", "--show-origin", "--list"])
    expect(output).not.toMatch(/\.gitconfig/)
  })
})

describe("exists and remove", () => {
  it("removes a legitimate workspace", async () => {
    const workspace = await manager.create("r")
    expect(manager.exists(workspace.directory)).toBe(true)
    manager.remove(workspace.directory)
    expect(manager.exists(workspace.directory)).toBe(false)
    expect(existsSync(workspacesDirectory)).toBe(true)
  })

  it("refuses a path outside the workspaces dir, '..', the dir itself and a symlink out", async () => {
    const workspace = await manager.create("r")
    const outside = join(root, "outside")
    mkdirSync(outside)
    writeFileSync(join(outside, "valuable.txt"), "x")
    expect(() => manager.remove(outside)).toThrow(/Refused/)
    expect(() =>
      manager.remove(join(workspace.directory, "..", "..", "outside")),
    ).toThrow(/Refused/)
    expect(() => manager.remove(workspacesDirectory)).toThrow(/Refused/)
    const link = join(workspacesDirectory, "link")
    symlinkSync(outside, link)
    expect(() => manager.remove(link)).toThrow(/Refused/)
    expect(() => manager.remove(outside)).toThrowError(
      expect.objectContaining({ code: "WORKSPACE_PATH_REFUSED" }),
    )
    expect(existsSync(join(outside, "valuable.txt"))).toBe(true)
    expect(existsSync(workspace.directory)).toBe(true)
  })
})
