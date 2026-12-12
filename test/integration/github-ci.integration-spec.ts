import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { AppError } from "@/core/errors/app-error"
import { deployErrorCodes } from "@/domain/deploy/application/deploy-error-codes"
import { OctokitCiGateway } from "@/infra/github/octokit-ci-gateway"
import type { GithubConfig } from "@/infra/github/github-config"

const token = "ghp_SECRET123456789token"
const sha = "a".repeat(40)

interface RecordedRequest {
  method: string
  url: string
  body: unknown
}

let server: Server
let baseUrl: string
let requests: RecordedRequest[] = []
let responder: (request: RecordedRequest) => { status: number; body?: unknown }

beforeAll(async () => {
  server = createServer(async (request, response) => {
    let text = ""
    for await (const chunk of request) text += chunk
    const recorded: RecordedRequest = {
      method: request.method!,
      url: request.url!,
      body: text ? JSON.parse(text) : undefined,
    }
    requests.push(recorded)
    const answer = responder(recorded)
    response
      .writeHead(answer.status, { "content-type": "application/json" })
      .end(answer.body === undefined ? "" : JSON.stringify(answer.body))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise((resolve) => server.close(resolve)))
afterEach(() => {
  requests = []
})

const gateway = (overrides: Partial<GithubConfig> = {}) =>
  new OctokitCiGateway({
    repo: "owner/name",
    token: token,
    baseBranch: "main",
    workflow: "deploy.yml",
    baseUrl,
    ...overrides,
  })

const catchError = async (promise: Promise<unknown>) =>
  (await promise.catch((error: unknown) => error)) as AppError

describe("mergePullRequest", () => {
  it("merges locked to the approved sha (squash by default)", async () => {
    responder = () => ({
      status: 200,
      body: { merged: true, sha: "b".repeat(40), message: "ok" },
    })

    expect(
      await gateway().mergePullRequest({ number: 7, headSha: sha }),
    ).toEqual({ sha: "b".repeat(40) })
    expect(requests[0]).toMatchObject({
      method: "PUT",
      url: "/repos/owner/name/pulls/7/merge",
      body: { sha: sha, merge_method: "squash" },
    })
  })

  it.each([
    [405, deployErrorCodes.mergeNotAllowed],
    [409, deployErrorCodes.mergeShaMismatch],
    [403, deployErrorCodes.mergeForbidden],
    [404, deployErrorCodes.pullRequestNotFound],
  ])(
    "status %i: does not force, exposes a coded error and does not leak the token",
    async (status, code) => {
      responder = () => ({ status, body: { message: `bad ${token}` } })

      const error = await catchError(
        gateway().mergePullRequest({ number: 7, headSha: sha }),
      )

      expect(error).toBeInstanceOf(AppError)
      expect(error.code).toBe(code)
      expect(JSON.stringify([error.message, error.details])).not.toContain(
        token,
      )
      expect(requests).toHaveLength(1) // no retry or alternative
    },
  )

  it("invalid input is refused without network", async () => {
    await expect(
      gateway().mergePullRequest({ number: 0, headSha: sha }),
    ).rejects.toMatchObject({
      code: deployErrorCodes.invalidPullRequestNumber,
    })
    await expect(
      gateway().mergePullRequest({ number: 1, headSha: "abc" }),
    ).rejects.toMatchObject({ code: deployErrorCodes.invalidHeadSha })
    await expect(
      gateway({ repo: "x" }).mergePullRequest({ number: 1, headSha: sha }),
    ).rejects.toMatchObject({ code: deployErrorCodes.invalidRepository })
    expect(requests).toHaveLength(0)
  })
})

describe("dispatchWorkflow", () => {
  it("dispatches on the ref by file name", async () => {
    responder = () => ({ status: 204 })

    const result = await gateway().dispatchWorkflow("main")

    expect(requests[0]).toMatchObject({
      method: "POST",
      url: "/repos/owner/name/actions/workflows/deploy.yml/dispatches",
      body: { ref: "main" },
    })
    expect(result.dispatchedAt).toBeInstanceOf(Date)
  })

  it("422 becomes a workflow_dispatch hint; odd workflow/ref are refused before the network", async () => {
    responder = () => ({ status: 422, body: { message: "x" } })
    await expect(gateway().dispatchWorkflow("main")).rejects.toMatchObject({
      code: deployErrorCodes.dispatchRejected,
    })

    requests = []
    await expect(
      gateway({ workflow: "../x" }).dispatchWorkflow("main"),
    ).rejects.toMatchObject({ code: deployErrorCodes.invalidWorkflow })
    await expect(gateway().dispatchWorkflow("a..b")).rejects.toMatchObject({
      code: deployErrorCodes.invalidRef,
    })
    await expect(
      gateway({ workflow: undefined }).dispatchWorkflow("main"),
    ).rejects.toMatchObject({ code: deployErrorCodes.workflowNotConfigured })
    expect(requests).toHaveLength(0)
  })
})

describe("findRun", () => {
  const since = new Date("2026-01-01T00:00:10Z")

  it("picks the oldest run created after the dispatch and ignores old ones", async () => {
    responder = () => ({
      status: 200,
      body: {
        total_count: 3,
        workflow_runs: [
          { id: 1, created_at: "2026-01-01T00:00:00Z" },
          { id: 3, created_at: "2026-01-01T00:00:30Z" },
          { id: 2, created_at: "2026-01-01T00:00:12Z" },
        ],
      },
    })

    expect(await gateway().findRun(since)).toBe(2)
    expect(requests[0]!.url).toContain("event=workflow_dispatch")
  })

  it("returns null when no new run shows up before the limit", async () => {
    responder = () => ({
      status: 200,
      body: { total_count: 0, workflow_runs: [] },
    })

    expect(await gateway({ pollIntervalMs: 1 }).findRun(since)).toBeNull()
  })
})

describe("watchRun", () => {
  const run = (status: string, conclusion: string | null = null) => ({
    status: 200,
    body: {
      status,
      conclusion,
      html_url: "https://github.com/owner/name/actions/runs/5",
    },
  })

  it("emits only status changes and ends on completed", async () => {
    const queue = [
      "queued",
      "queued",
      "in_progress",
      "in_progress",
      "completed",
    ]
    responder = () => run(queue.shift()!, queue.length ? null : "success")

    const seen = []
    for await (const status of gateway({ pollIntervalMs: 5 }).watchRun(5)) {
      seen.push(status)
    }

    expect(
      seen.map((status) =>
        "timedOut" in status ? "timed_out" : status.status,
      ),
    ).toEqual(["queued", "in_progress", "completed"])
    expect(seen.at(-1)).toMatchObject({ conclusion: "success" })
    expect(requests).toHaveLength(5)
  })

  it("on timeout reports timedOut and stops polling", async () => {
    responder = () => run("in_progress")

    const seen = []
    for await (const status of gateway({
      pollIntervalMs: 5,
      runTimeoutMs: 40,
    }).watchRun(5)) {
      seen.push(status)
    }

    expect(seen.at(-1)).toEqual({ timedOut: true })
  })

  it("a missing run gives a coded error without the token", async () => {
    responder = () => ({ status: 404, body: { message: token } })

    const error = await catchError(
      (async () => {
        for await (const status of gateway().watchRun(5)) void status
      })(),
    )

    expect(error.code).toBe(deployErrorCodes.runNotFound)
    expect(JSON.stringify([error.message, error.details])).not.toContain(token)
  })
})
