import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { container } from "tsyringe"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { Session } from "@/domain/agent/enterprise/entities/session"
import { SessionRepository } from "@/domain/agent/application/repositories/session-repository"
import { SpendRepository } from "@/domain/agent/application/repositories/spend-repository"
import { AuditEntry } from "@/domain/audit/enterprise/entities/audit-entry"
import { AuditRepository } from "@/domain/audit/application/repositories/audit-repository"
import { CreatePairingCodeUseCase } from "@/domain/owner/application/use-cases/create-pairing-code"
import { PairOwnerUseCase } from "@/domain/owner/application/use-cases/pair-owner"
import { OwnerRepository } from "@/domain/owner/application/repositories/owner-repository"
import { encodeCallbackData } from "@/domain/proposal/application/services/callback-data"
import { PresentProposalUseCase } from "@/domain/proposal/application/use-cases/present-proposal"
import { registerAgent } from "@/infra/container/register-agent"
import { registerDatabase } from "@/infra/container/register-database"
import { DeployGuard } from "@/domain/deploy/application/services/deploy-guard"
import { createBot } from "@/infra/telegram/bot"
import { createWorkerServer } from "@/infra/worker/server"
import { FakeLlmProvider, fakePrices } from "../helpers/fake-llm-provider"
import { FakeCiGateway } from "../helpers/fake-ci-gateway"
import { FakePullRequestGateway } from "../helpers/fake-pull-request-gateway"
import { FakeWorkspaceManager } from "../helpers/fake-workspace-manager"

interface Call {
  method: string
  payload: Record<string, unknown>
}

const token = "123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0"
const ownerId = 111
let directory: string
let server: ReturnType<typeof createWorkerServer>
let workerUrl: string
let calls: Call[]
let failSending: boolean
let updateId = 0

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "oncall-agent-bot-"))
  mkdirSync(join(directory, "repo"))
  server = createWorkerServer({
    repoPath: join(directory, "repo"),
    maxBudgetUsd: 0.5,
    timeoutMs: 20_000,
    provider: new FakeLlmProvider(),
    prices: fakePrices,
    dataDir: join(directory, "data"),
    maxConcurrent: 3,
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  workerUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => {
    server.closeAllConnections()
    server.close(resolve)
  })
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  container.reset()
  registerDatabase(":memory:")
  registerAgent()
  container.registerInstance("WorkerUrl", workerUrl)
  calls = []
  failSending = false
})

interface Fakes {
  workspaces: FakeWorkspaceManager
  pullRequests: FakePullRequestGateway
  ci: FakeCiGateway
}

/** Registers the optional modules (publishing and deploy) with fakes. */
function withPublishing(options: { deploy: boolean }): Fakes {
  const fakes: Fakes = {
    workspaces: new FakeWorkspaceManager(),
    pullRequests: new FakePullRequestGateway(),
    ci: new FakeCiGateway(),
  }
  container.registerInstance("WorkspaceManager", fakes.workspaces)
  container.registerInstance("PullRequestGateway", fakes.pullRequests)
  container.registerInstance("GithubConfig", {
    repo: "owner/name",
    token: "ghp_x",
    baseBranch: "main",
    workflow: "deploy.yml",
  })

  if (options.deploy) {
    container.registerInstance("CiGateway", fakes.ci)
    container.registerInstance("DeployConfig", {
      baseBranch: "main",
      workflow: "deploy.yml",
    })
    container.registerInstance("DeployGuard", new DeployGuard())
  }

  return fakes
}

function build(
  options: { workerUrl?: string; typingIntervalMs?: number } = {},
) {
  if (options.workerUrl) {
    container.registerInstance("WorkerUrl", options.workerUrl)
  }

  const logs: string[] = []
  const { bot, waitForPending } = createBot({
    token,
    typingIntervalMs: options.typingIntervalMs ?? 4000,
    log: (message) => logs.push(message),
    botInfo: {
      id: 1,
      is_bot: true,
      first_name: "B",
      username: "oncall_bot",
      can_join_groups: true,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
      can_connect_to_business: false,
      has_main_web_app: false,
      has_topics_enabled: false,
      allows_users_to_create_topics: false,
    } as never,
  })

  // simulated Telegram: no network
  bot.api.config.use(async (_previous, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> })
    if (failSending && method === "sendMessage")
      throw new Error("telegram down")

    return {
      ok: true,
      result:
        method === "sendMessage"
          ? { message_id: 1, date: 0, chat: { id: 1, type: "private" } }
          : true,
    } as never
  })

  return { bot, waitForPending, logs }
}

const message = (
  text: string | undefined,
  options: {
    from?: number
    chat?: "private" | "supergroup"
    thread?: number
  } = {},
) =>
  ({
    update_id: ++updateId,
    message: {
      message_id: updateId,
      date: 0,
      text,
      from: { id: options.from ?? ownerId, is_bot: false, first_name: "x" },
      chat: {
        id: options.chat === "supergroup" ? -1001 : (options.from ?? ownerId),
        type: options.chat ?? "private",
      },
      ...(options.thread
        ? { is_topic_message: true, message_thread_id: options.thread }
        : {}),
    },
  }) as never

const tap = (data: string, from = ownerId) =>
  ({
    update_id: ++updateId,
    callback_query: {
      id: "cb",
      chat_instance: "c",
      data,
      from: { id: from, is_bot: false, first_name: "x" },
      message: {
        message_id: 5,
        date: 0,
        chat: { id: from, type: "private" },
        text: "proposal",
      },
    },
  }) as never

const pair = async () => {
  const created = await container.resolve(CreatePairingCodeUseCase).execute()
  if (created.kind !== "created") throw new Error("already paired")
  await container
    .resolve(PairOwnerUseCase)
    .execute({ code: created.code, telegramId: ownerId })
}
const texts = () =>
  calls
    .filter((call) => call.method === "sendMessage")
    .map((call) => String(call.payload.text))
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const sessions = () => container.resolve<SessionRepository>("SessionRepository")

describe("pairing and access", () => {
  it("/start <code> pairs, greets the owner and changes who can talk", async () => {
    const { bot } = build()
    const created = await container.resolve(CreatePairingCodeUseCase).execute()
    if (created.kind !== "created") throw new Error("already paired")
    await bot.handleUpdate(message(`/start ${created.code}`))
    const owner = await container
      .resolve<OwnerRepository>("OwnerRepository")
      .find()
    expect(owner?.telegramId).toBe(ownerId)
    expect(texts()[0]).toContain("Pareado")
  })

  it("strangers and messages before pairing get no reply at all", async () => {
    const { bot, waitForPending } = build()
    await bot.handleUpdate(message("hi")) // no owner yet
    await pair()
    await bot.handleUpdate(message("what happened?", { from: 222 })) // stranger
    await bot.handleUpdate(message("/cancelar", { from: 222 }))
    await waitForPending()
    expect(calls).toEqual([])
  })
})

describe("triage through Telegram", () => {
  it("replies with the agent's answer and shows 'typing'", async () => {
    await pair()
    const { bot, waitForPending } = build()
    await bot.handleUpdate(message("what happened with checkout?"))
    await waitForPending()
    expect(
      calls.some(
        (call) =>
          call.method === "sendChatAction" && call.payload.action === "typing",
      ),
    ).toBe(true)
    // the fake agent's answer is the "ok" result
    expect(texts()).toEqual(["ok"])
    expect(await sessions().find(ownerId, 0)).not.toBeNull()
  })

  it("in a topic, replies inside the topic and each topic has its own session", async () => {
    await pair()
    const { bot, waitForPending } = build()
    await bot.handleUpdate(message("a", { chat: "supergroup", thread: 77 }))
    await bot.handleUpdate(message("b", { chat: "supergroup", thread: 88 }))
    await waitForPending()
    const sent = calls.filter((call) => call.method === "sendMessage")
    expect(sent.map((call) => call.payload.message_thread_id).sort()).toEqual([
      77, 88,
    ])
    expect((await sessions().find(-1001, 77))?.claudeSessionId).not.toBe(
      (await sessions().find(-1001, 88))?.claudeSessionId,
    )
    expect(await sessions().find(-1001, 0)).toBeNull()
  })

  it("/novo forgets the topic session", async () => {
    await pair()
    const { bot, waitForPending } = build()
    await bot.handleUpdate(message("a"))
    await waitForPending()
    expect(await sessions().find(ownerId, 0)).not.toBeNull()
    await bot.handleUpdate(message("/novo"))
    expect(await sessions().find(ownerId, 0)).toBeNull()
    expect(texts().at(-1)).toContain("nova")
  })

  it("the question does not block the queue: /cancelar interrupts a running question", async () => {
    await pair()
    const { bot, waitForPending } = build()
    const start = Date.now()
    await bot.handleUpdate(message("sleep"))
    expect(Date.now() - start).toBeLessThan(500) // handleUpdate returns without waiting for the agent
    await wait(400)
    await bot.handleUpdate(message("something else")) // same topic, still busy
    await bot.handleUpdate(message("/cancelar"))
    await waitForPending()
    const sent = texts()
    expect(
      sent.filter((text) => text.includes("Ainda estou trabalhando")),
    ).toHaveLength(1)
    expect(sent.filter((text) => text === "Cancelado.")).toHaveLength(1) // no duplicate reply
  })

  it("keeps 'typing' while working and stops when done", async () => {
    await pair()
    const { bot, waitForPending } = build({ typingIntervalMs: 60 })
    await bot.handleUpdate(message("sleep", { chat: "supergroup", thread: 5 }))
    await wait(500)
    const during = calls.filter((call) => call.method === "sendChatAction")
    expect(during.length).toBeGreaterThanOrEqual(3)
    expect(during.every((call) => call.payload.message_thread_id === 5)).toBe(
      true,
    )
    await bot.handleUpdate(
      message("/cancelar", { chat: "supergroup", thread: 5 }),
    )
    await waitForPending()
    const count = calls.filter(
      (call) => call.method === "sendChatAction",
    ).length
    await wait(300)
    expect(
      calls.filter((call) => call.method === "sendChatAction").length,
    ).toBe(count)
  })
})

describe("repeated updates", () => {
  it("Telegram redelivers the same update: replies only once", async () => {
    await pair()
    const { bot, waitForPending } = build()
    const update = message("what happened?")
    await bot.handleUpdate(update)
    await bot.handleUpdate(update)
    await waitForPending()
    expect(texts()).toEqual(["ok"])
  })
})

describe("error situations", () => {
  it("refuses with the reason when the daily limit is exhausted", async () => {
    await pair()
    await container
      .resolve<SpendRepository>("SpendRepository")
      .add(5, new Date())
    const { bot, waitForPending } = build()
    await bot.handleUpdate(message("x"))
    await waitForPending()
    expect(texts()[0]).toContain("Limite diário")
  })

  it("warns when the agent is unavailable", async () => {
    await pair()
    const { bot, waitForPending } = build({ workerUrl: "http://127.0.0.1:1" })
    await bot.handleUpdate(message("x"))
    await waitForPending()
    expect(texts()[0]).toContain("indisponível")
  })

  it("unknown command and non-text message get guidance, without calling the agent", async () => {
    await pair()
    const { bot, waitForPending } = build()
    await bot.handleUpdate(message("/whatever"))
    await bot.handleUpdate(message(undefined))
    await waitForPending()
    expect(texts()[0]).toContain("Não conheço")
    expect(texts()[1]).toContain("só entendo texto")
    expect(await sessions().find(ownerId, 0)).toBeNull()
  })

  it("/rollback does not exist without CI configured", async () => {
    await pair()
    const { bot, waitForPending } = build()
    await bot.handleUpdate(message("/rollback"))
    await waitForPending()
    expect(texts()[0]).toContain("Não conheço")
  })

  it("a Telegram send failure does not take the bot down and the error goes to the log without the token", async () => {
    await pair()
    const { bot, waitForPending, logs } = build()
    failSending = true
    await bot.handleUpdate(message("x"))
    await waitForPending()
    expect(logs.join("\n")).toContain("error replying")
    expect(logs.join("\n")).not.toContain("AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0")
    failSending = false
    await bot.handleUpdate(message("y")) // keeps working
    await waitForPending()
    expect(texts().at(-1)).toBe("ok")
  })
})

/** Creates a pending proposal through the real use-case; returns its three buttons' callback data. */
async function pendingProposal(
  fakes: Fakes,
  testsResult: "pass" | "fail" | "none" = "pass",
) {
  const workspace = await fakes.workspaces.create("fix")
  fakes.workspaces.edit(workspace.directory, "src/a.ts", "x")
  const result = await container.resolve(PresentProposalUseCase).execute({
    workspace,
    summary: "Fix null",
    testsResult,
  })
  if (result.kind !== "proposal") throw new Error("expected a proposal")

  return {
    workspace,
    approve: encodeCallbackData(result.buttons[0]!),
    proposalId: result.proposalId,
  }
}

describe("proposal buttons", () => {
  it("approve: removes the buttons, publishes and replies with the PR link", async () => {
    await pair()
    const fakes = withPublishing({ deploy: false })
    const { bot } = build()
    const proposal = await pendingProposal(fakes)
    await bot.handleUpdate(tap(proposal.approve))
    expect(fakes.pullRequests.pushed).toHaveLength(1)
    expect(texts().at(-1)).toBe(
      "PR aberto: https://github.com/owner/name/pull/9",
    )
    expect(calls.some((call) => call.method === "editMessageReplyMarkup")).toBe(
      true,
    )
  })

  it("approve with CI configured offers the Publish button", async () => {
    await pair()
    const fakes = withPublishing({ deploy: true })
    const { bot } = build()
    const proposal = await pendingProposal(fakes)
    await bot.handleUpdate(tap(proposal.approve))
    const last = calls.filter((call) => call.method === "sendMessage").at(-1)!
    expect(JSON.stringify(last.payload.reply_markup)).toContain(
      `p:${proposal.proposalId}:`,
    )
  })

  it("approve without publishing configured only says so", async () => {
    await pair()
    const workspaces = new FakeWorkspaceManager()
    container.registerInstance("WorkspaceManager", workspaces)
    const { bot } = build()
    const proposal = await pendingProposal({
      workspaces,
      pullRequests: new FakePullRequestGateway(),
      ci: new FakeCiGateway(),
    })
    await bot.handleUpdate(tap(proposal.approve))
    expect(texts().at(-1)).toContain("publicação não está configurada")
  })

  it("a stranger tapping the button: nothing happens (nothing is published)", async () => {
    await pair()
    const fakes = withPublishing({ deploy: false })
    const { bot } = build()
    const proposal = await pendingProposal(fakes)
    await bot.handleUpdate(tap(proposal.approve, 222))
    expect(fakes.pullRequests.pushed).toEqual([])
    expect(texts()).toEqual([])
  })

  it("failed tests ask for an extra confirmation with buttons; changed code only warns", async () => {
    await pair()
    const fakes = withPublishing({ deploy: false })
    const { bot } = build()
    const failing = await pendingProposal(fakes, "fail")
    await bot.handleUpdate(tap(failing.approve))
    const sent = calls.find((call) => call.method === "sendMessage")!
    expect(sent.payload.text).toBe(
      "Os testes falharam nesta proposta. Aprovar mesmo assim?",
    )
    expect(JSON.stringify(sent.payload.reply_markup)).toContain("y:")

    calls = []
    const changed = await pendingProposal(fakes)
    fakes.workspaces.edit(changed.workspace.directory, "src/b.ts", "y")
    await bot.handleUpdate(tap(changed.approve))
    expect(texts()).toEqual([
      "O código mudou depois da proposta. Peça uma nova proposta.",
    ])
  })
})

describe("Publish and /rollback", () => {
  it("Publish button merges and follows the deploy; only for the owner", async () => {
    await pair()
    const fakes = withPublishing({ deploy: true })
    const { bot, waitForPending } = build()
    const proposal = await pendingProposal(fakes)
    await bot.handleUpdate(tap(proposal.approve))
    const publishData = `p:${proposal.proposalId}:${proposal.approve.split(":")[2]}`
    calls = []
    await bot.handleUpdate(tap(publishData, 222)) // stranger
    await bot.handleUpdate(tap(publishData))
    await waitForPending()
    expect(fakes.ci.calls).toContain("merge")
    expect(fakes.ci.calls).toContain("dispatch")
    expect(texts()).toEqual([
      "Merge feito no main.",
      "Deploy: em andamento…",
      "Deploy: concluído com sucesso. u",
    ])
  })

  it("/rollback lists the deploys; b: asks for confirmation; B: runs it (owner only)", async () => {
    await pair()
    const fakes = withPublishing({ deploy: true })
    fakes.ci.deploys = [
      { runId: 41, sha: "abcdef1234567", at: "2026-12-01T10:00:00Z", url: "u" },
    ]
    const { bot, waitForPending } = build()
    await bot.handleUpdate(message("/rollback"))
    await waitForPending()
    expect(texts()[0]).toBe("Para qual deploy quer voltar?")
    expect(
      JSON.stringify(
        calls.find((call) => call.method === "sendMessage")!.payload
          .reply_markup,
      ),
    ).toContain("b:41")

    calls = []
    await bot.handleUpdate(tap("b:41"))
    await waitForPending()
    expect(texts()[0]).toContain("Confirma o rollback para o deploy 41")
    expect(fakes.ci.calls).not.toContain("rerun:41") // never on the first tap

    calls = []
    await bot.handleUpdate(tap("B:42", 222)) // stranger
    await bot.handleUpdate(tap("B:41"))
    await waitForPending()
    expect(fakes.ci.calls).toContain("rerun:41")
    expect(fakes.ci.calls).not.toContain("rerun:42")
    expect(texts()[0]).toBe("Rollback iniciado.")
    expect(texts().at(-1)).toBe("Rollback: concluído com sucesso. u")
  })
})

describe("/status and /historico", () => {
  it("show session, spend, last deploy and the actions with who/when/sha/PR", async () => {
    await pair()
    await container
      .resolve<SpendRepository>("SpendRepository")
      .add(1.5, new Date())
    await sessions().save(
      Session.create({
        chatId: ownerId,
        threadId: 0,
        claudeSessionId: "s",
        mode: "triage",
        updatedAt: new Date(),
      }),
    )
    const audit = container.resolve<AuditRepository>("AuditRepository")
    await audit.add(
      AuditEntry.create({
        at: new Date(),
        action: "pr_opened",
        proposalId: "p1",
        sha: "abcdef1234567",
        pr: 9,
      }),
    )
    await audit.add(
      AuditEntry.create({
        at: new Date(),
        action: "deploy_success",
        proposalId: "p1",
        sha: null,
        pr: null,
      }),
    )
    const { bot } = build()
    await bot.handleUpdate(message("/status"))
    await bot.handleUpdate(message("/historico"))
    const [status = "", history = ""] = texts()
    expect(status).toContain("Sessão: ativa (triage)")
    expect(status).toContain("US$ 1.50 de US$ 5.00")
    expect(status).toContain("Último deploy: deploy concluído")
    expect(history).toContain(`dono ${ownerId}`)
    expect(history).toMatch(/PR aberto · proposta p1 · sha abcdef1 · PR #9/)
    expect(history.indexOf("deploy concluído")).toBeLessThan(
      history.indexOf("PR aberto"),
    ) // newest first
  })
})
