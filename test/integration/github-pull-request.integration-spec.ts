import { execFileSync } from "node:child_process"
import { createServer, type IncomingMessage, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { runGit } from "@/infra/git/run-git"
import { OctokitPullRequestGateway } from "@/infra/github/octokit-pull-request-gateway"
import type { GithubConfig } from "@/infra/github/github-config"

// Spies on runGit (keeping its behavior) to prove what goes in argv.
vi.mock("@/infra/git/run-git", async (original) => {
  const module = await original<typeof import("@/infra/git/run-git")>()

  return { ...module, runGit: vi.fn(module.runGit) }
})

const token = "ghp_SECRET123456789token"
const basicAuth = Buffer.from(`x-access-token:${token}`).toString("base64")

interface Recorded {
  method: string
  url: string
  auth?: string
  body: Record<string, string> | undefined
}
let server: Server
let baseUrl: string
let requests: Recorded[] = []
let reply: { status: number; body: unknown } | undefined
let open: unknown[] = []

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
  })

beforeAll(async () => {
  server = createServer(async (request: IncomingMessage, response) => {
    let text = ""
    for await (const chunk of request) text += chunk
    requests.push({
      method: request.method!,
      url: request.url!,
      auth: request.headers.authorization,
      body: text ? JSON.parse(text) : undefined,
    })
    const answer =
      reply ??
      (request.method === "GET"
        ? { status: 200, body: open }
        : {
            status: 201,
            body: {
              number: 7,
              html_url: "https://github.com/owner/name/pull/7",
            },
          })
    response
      .writeHead(answer.status, { "content-type": "application/json" })
      .end(JSON.stringify(answer.body))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise((resolve) => server.close(resolve)))
afterEach(() => {
  requests = []
  reply = undefined
  open = []
})

const gateway = (overrides: Partial<GithubConfig> = {}) =>
  new OctokitPullRequestGateway({
    repo: "owner/name",
    token: token,
    baseBranch: "main",
    baseUrl,
    ...overrides,
  })
const openPullRequest = (
  input: { head?: string; title?: string; body?: string } = {},
  overrides: Partial<GithubConfig> = {},
) =>
  gateway(overrides).openPullRequest({
    head: "oncall/fix-1",
    title: "T",
    body: "B",
    ...input,
  })

describe("openPullRequest", () => {
  it("creates the PR with head/base/title/body and sends the Authorization", async () => {
    const result = await openPullRequest()
    expect(result).toEqual({
      number: 7,
      url: "https://github.com/owner/name/pull/7",
      alreadyExisted: false,
    })
    const post = requests.find((request) => request.method === "POST")!
    expect(post.url).toBe("/repos/owner/name/pulls")
    expect(post.body).toMatchObject({
      head: "oncall/fix-1",
      base: "main",
      title: "T",
      body: "B",
    })
    expect(post.auth).toBe(`token ${token}`)
  })

  it("cuts the title at 200 and the body at 20,000", async () => {
    await openPullRequest({ title: "t".repeat(500), body: "b".repeat(30_000) })
    const post = requests.find((request) => request.method === "POST")!
    expect(post.body?.title).toHaveLength(200)
    expect(post.body?.body).toHaveLength(20_000)
  })

  it("PR already existing for the head: returns it without creating another", async () => {
    open = [{ number: 3, html_url: "https://github.com/owner/name/pull/3" }]
    const result = await openPullRequest()
    expect(result).toEqual({
      number: 3,
      url: "https://github.com/owner/name/pull/3",
      alreadyExisted: true,
    })
    expect(requests.some((request) => request.method === "POST")).toBe(false)
    expect(requests[0]!.url).toContain("head=owner%3Aoncall%2Ffix-1")
  })

  it.each([
    [401, "GITHUB_UNAUTHORIZED"],
    [403, "GITHUB_FORBIDDEN"],
    [404, "GITHUB_NOT_FOUND"],
    [422, "GITHUB_UNPROCESSABLE"],
  ])(
    "status %i becomes a clear error with code %s and no token",
    async (status, code) => {
      reply = { status, body: { message: `bad ${token}` } }
      const error = await openPullRequest().catch((caught: Error) => caught)
      expect(error).toMatchObject({
        name: "AppError",
        code,
        details: { status },
      })
      expect((error as Error).message).toContain(String(status))
      expect((error as Error).message).not.toContain(token)
    },
  )

  it("other errors do not leak the token either", async () => {
    reply = { status: 500, body: { message: `failure with ${token}` } }
    const error = (await openPullRequest().catch(
      (caught: Error) => caught,
    )) as Error & { code: string }
    expect(error.code).toBe("GITHUB_REQUEST_FAILED")
    expect(error.message).not.toContain(token)
  })

  it("an invalid repository is refused before any network call", async () => {
    await expect(
      openPullRequest({}, { repo: "owner/name/../x" }),
    ).rejects.toMatchObject({
      code: "INVALID_REPOSITORY",
    })
    await expect(openPullRequest({}, { repo: "nobar" })).rejects.toMatchObject({
      code: "INVALID_REPOSITORY",
    })
    expect(requests).toHaveLength(0)
  })
})

describe("getBaseSha", () => {
  it("reads the sha of the configured base branch", async () => {
    reply = { status: 200, body: { commit: { sha: "abc123" } } }
    expect(await gateway().getBaseSha()).toBe("abc123")
    expect(requests[0]!.url).toBe("/repos/owner/name/branches/main")
  })

  it("maps GitHub errors to stable codes", async () => {
    reply = { status: 404, body: { message: "Not Found" } }
    await expect(gateway().getBaseSha()).rejects.toMatchObject({
      code: "GITHUB_NOT_FOUND",
    })
  })
})

describe("pushBranch", () => {
  let directory: string
  let clone: string
  let bare: string
  const pushBranchName = "oncall/fix-1"
  const mock = vi.mocked(runGit)

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), "oncall-push-"))
    bare = join(directory, "remote.git")
    clone = join(directory, "clone")
    execFileSync("git", ["init", "-q", "--bare", bare])
    execFileSync("git", ["init", "-q", clone])
    git(clone, "checkout", "-q", "-b", pushBranchName)
    writeFileSync(join(clone, "a.txt"), "hi")
    git(clone, "add", "-A")
    git(clone, "commit", "-q", "-m", "x")
  })
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  it("the commit reaches the remote on the right branch, with no token in argv or .git/config", async () => {
    mock.mockClear()
    await gateway({ remote: bare }).pushBranch(clone, pushBranchName)
    expect(git(bare, "rev-parse", `refs/heads/${pushBranchName}`).trim()).toBe(
      git(clone, "rev-parse", "HEAD").trim(),
    )

    // (a) clean clone config; (b) no argument holds the token; the header goes only in the environment.
    expect(readFileSync(join(clone, ".git", "config"), "utf8")).not.toMatch(
      new RegExp(`${token}|${basicAuth}`),
    )
    expect(mock).toHaveBeenCalled()
    for (const [, args, environment] of mock.mock.calls) {
      expect(JSON.stringify(args)).not.toContain(token)
      expect(JSON.stringify(args)).not.toContain(basicAuth)
      expect(environment?.GIT_CONFIG_VALUE_0).toBe(
        `Authorization: Basic ${basicAuth}`,
      )
    }
  })

  it("defaults the remote to the configured repository's https URL, not the clone's origin", async () => {
    mock.mockClear()
    mock.mockRejectedValueOnce(new Error("no network in tests"))
    await gateway()
      .pushBranch(clone, pushBranchName)
      .catch(() => undefined)
    expect(mock.mock.calls[0]![1]).toContain(
      "https://github.com/owner/name.git",
    )
  })

  it("never uses force: no --force/+refspec argument", async () => {
    mock.mockClear()
    await gateway({ remote: bare }).pushBranch(clone, pushBranchName)
    const args = mock.mock.calls[0]![1]
    expect(args.some((argument) => /force|^\+|:\+|^-f$/.test(argument))).toBe(
      false,
    )
  })

  it.each([
    "main",
    "feature/x",
    "oncall/",
    "+oncall/x",
    "oncall/x --force",
    "oncall/../main",
    "oncall/+x",
    "--force",
    "bombeiro/old",
  ])("refuses the branch %s", async (branch) => {
    mock.mockClear()
    await expect(
      gateway({ remote: bare }).pushBranch(clone, branch),
    ).rejects.toMatchObject({
      code: "INVALID_BRANCH",
    })
    expect(mock).not.toHaveBeenCalled()
  })

  it("does not overwrite divergent history (push rejected, no force)", async () => {
    const other = join(directory, "other")
    execFileSync("git", ["clone", "-q", bare, other])
    git(other, "checkout", "-q", pushBranchName)
    git(other, "commit", "-q", "--allow-empty", "-m", "remote advances")
    git(other, "push", "-q", "origin", pushBranchName)
    git(clone, "commit", "-q", "--allow-empty", "-m", "local diverges")
    await expect(
      gateway({ remote: bare }).pushBranch(clone, pushBranchName),
    ).rejects.toMatchObject({
      code: "GIT_PUSH_FAILED",
    })
  })

  it("a push error does not leak the token (nonexistent remote, URL and header with the token)", async () => {
    const error = (await gateway({
      remote: `http://x-access-token:${token}@127.0.0.1:1/owner/name.git`,
    })
      .pushBranch(clone, pushBranchName)
      .catch((caught: Error) => caught)) as Error
    expect(error).toBeInstanceOf(Error)
    expect(error.message).not.toContain(token)
    expect(error.message).not.toContain(basicAuth)
    expect(error.message).toContain("Git push failed")
  })

  it("masks the token that git itself echoes on stderr (remote path contains the token)", async () => {
    const error = (await gateway({ remote: `/nonexistent/${token}` })
      .pushBranch(clone, pushBranchName)
      .catch((caught: Error) => caught)) as Error
    expect(error.message).toContain("***")
    expect(error.message).not.toContain(token)
  })

  it("refuses a remote that looks like an option", async () => {
    await expect(
      gateway({ remote: "--upload-pack=x" }).pushBranch(clone, pushBranchName),
    ).rejects.toMatchObject({
      code: "INVALID_REMOTE",
    })
  })
})
