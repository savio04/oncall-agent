import { describe, expect, it } from "vitest"
import { deployErrorCodes } from "@/domain/deploy/application/deploy-error-codes"
import { proposalErrorCodes } from "@/domain/proposal/application/proposal-error-codes"
import { AuditEntry } from "@/domain/audit/enterprise/entities/audit-entry"
import { Session } from "@/domain/agent/enterprise/entities/session"
import { AgentPresenter } from "@/infra/telegram/presenters/agent-presenter"
import { AuditPresenter } from "@/infra/telegram/presenters/audit-presenter"
import { DeployPresenter } from "@/infra/telegram/presenters/deploy-presenter"
import { ErrorPresenter } from "@/infra/telegram/presenters/error-presenter"
import { HelpPresenter } from "@/infra/telegram/presenters/help-presenter"
import { ProposalPresenter } from "@/infra/telegram/presenters/proposal-presenter"

const entry = (
  action: string,
  extra: Partial<{ proposalId: string; sha: string; pr: number }> = {},
) =>
  AuditEntry.create({
    at: new Date("2026-12-10T12:34:56Z"),
    action,
    proposalId: extra.proposalId ?? null,
    sha: extra.sha ?? null,
    pr: extra.pr ?? null,
  })

describe("ErrorPresenter", () => {
  it("every deploy and proposal error code has a pt-BR text", () => {
    const codes = [
      ...Object.values(deployErrorCodes),
      ...Object.values(proposalErrorCodes),
    ]
    for (const code of codes) {
      expect(ErrorPresenter.codes()).toContain(code)
    }
  })

  it("renders details and falls back to the message for unknown codes", () => {
    expect(
      ErrorPresenter.toText({
        code: deployErrorCodes.mergeNotAllowed,
        message: "x",
        details: { link: "https://github.com/a/b/pull/1" },
      }),
    ).toContain("https://github.com/a/b/pull/1")
    expect(
      ErrorPresenter.toText({ code: "SOMETHING_NEW", message: "english" }),
    ).toBe("english")
    expect(
      ErrorPresenter.toText({
        code: deployErrorCodes.workflowNotFound,
        message: "x",
        details: { operation: "dispatch" },
      }),
    ).toContain("workflow_dispatch")
  })
})

describe("AgentPresenter", () => {
  it("maps run failures and the cancel special case", () => {
    const failed = (error: string) =>
      AgentPresenter.present(
        {
          kind: "result",
          ok: false,
          text: "",
          sessionId: null,
          costUsd: 0,
          denials: [],
          error,
        },
        "triage",
      )
    expect(failed("cancelled")?.text).toBeNull()
    expect(failed("timeout")?.text).toContain("Demorei demais")
    expect(failed("error_max_budget_usd")?.text).toContain("limite de custo")
    expect(failed("boom")?.text).toContain("Não consegui concluir")
    expect(failed("LLM_AUTH_FAILED")?.text).toContain("LLM_API_KEY")
    expect(failed("LLM_RATE_LIMITED")?.text).toContain("limitou o uso")
    expect(failed("LLM_REQUEST_REJECTED")?.text).toContain("LLM_MODEL")
    expect(failed("boom")?.failure).toContain("boom")
  })

  it("renders refusal, busy and unavailable", () => {
    expect(
      AgentPresenter.present(
        {
          kind: "refused",
          reason: "DAILY_LIMIT_REACHED",
          spentToday: 5,
          limitUsd: 5,
        },
        "triage",
      )?.text,
    ).toBe("Limite diário atingido (US$ 5.00 de US$ 5.00).")
    expect(AgentPresenter.present({ kind: "busy" }, "triage")?.text).toContain(
      "/cancelar",
    )
    expect(
      AgentPresenter.present({ kind: "unavailable" }, "triage")?.text,
    ).toContain("indisponível")
    expect(
      AgentPresenter.present({ kind: "unavailable" }, "fix")?.text,
    ).toContain("preparar a correção")
  })

  it("answer with denied tools lists them once", () => {
    const reply = AgentPresenter.present(
      {
        kind: "result",
        ok: true,
        text: "ok",
        sessionId: "s",
        costUsd: 0,
        denials: ["Bash", "Bash"],
      },
      "triage",
    )
    expect(reply?.text).toContain("Bloqueei ferramentas")
    expect(reply?.text?.match(/Bash/g)).toHaveLength(1)
  })
})

describe("AuditPresenter", () => {
  it("history shows who/when/what, newest first", () => {
    const text = AuditPresenter.history(
      [
        entry("deploy_success", { proposalId: "p1" }),
        entry("pr_opened", { proposalId: "p1", sha: "abcdef1234567", pr: 9 }),
      ],
      111,
    )
    expect(text).toContain("dono 111")
    expect(text).toMatch(/PR aberto · proposta p1 · sha abcdef1 · PR #9/)
    expect(text.indexOf("deploy concluído")).toBeLessThan(
      text.indexOf("PR aberto"),
    )
    expect(AuditPresenter.history([], null)).toBe("Ainda não fiz nenhuma ação.")
  })

  it("status shows session, spend and last deploy", () => {
    const session = Session.create({
      chatId: 1,
      threadId: 0,
      claudeSessionId: "s",
      mode: "triage",
      updatedAt: new Date("2026-12-10T12:00:00Z"),
    })
    const text = AuditPresenter.status({
      session,
      spentToday: 1.5,
      maxPerDayUsd: 5,
      lastDeployEntry: entry("deploy_success"),
    })
    expect(text).toContain("Sessão: ativa (triage)")
    expect(text).toContain("US$ 1.50 de US$ 5.00")
    expect(text).toContain("Último deploy: deploy concluído")
    expect(
      AuditPresenter.status({
        session: null,
        spentToday: 0,
        maxPerDayUsd: 5,
        lastDeployEntry: null,
      }),
    ).toContain("nenhum registrado")
  })
})

describe("ProposalPresenter and DeployPresenter", () => {
  it("renders a proposal with files, warnings, tests line and 3 buttons", () => {
    const message = ProposalPresenter.present({
      kind: "proposal",
      proposalId: "a".repeat(12),
      summary: "Fix null",
      testsResult: "fail",
      files: ["a.ts"],
      flagged: [{ file: "package.json", reason: "package_manifest" }],
      diff: "diff",
      buttons: ["approve", "reject", "adjust"].map((action) => ({
        action: action as "approve" | "reject" | "adjust",
        proposalId: "a".repeat(12),
        diffHash: "b".repeat(64),
      })),
    })
    expect(message.text).toContain("• a.ts")
    expect(message.text).toContain(
      "package.json — scripts e dependências do projeto",
    )
    expect(message.text).toContain("FALHARAM")
    expect(message.buttons?.[0]?.map((button) => button.text)).toEqual([
      "Aprovar",
      "Recusar",
      "Ajustar",
    ])
    expect(message.buttons?.[0]?.[0]?.data).toBe(
      `a:${"a".repeat(12)}:${"b".repeat(16)}`,
    )
  })

  it("renders deploy progress and rollback confirmation", () => {
    expect(
      DeployPresenter.progress(
        { kind: "completed", conclusion: "success", url: "u" },
        "Deploy",
      ),
    ).toBe("Deploy: concluído com sucesso. u")
    expect(
      DeployPresenter.progress(
        { kind: "completed", conclusion: "failure", url: "u" },
        "Deploy",
      ),
    ).toContain('terminou com "failure"')
    expect(
      DeployPresenter.progress({ kind: "started", runId: 1 }, "Rollback"),
    ).toBe("Rollback iniciado.")
    expect(
      DeployPresenter.progress({ kind: "started", runId: 1 }, "Deploy"),
    ).toBeNull()
    expect(
      DeployPresenter.rollbackOutcome({
        kind: "needs_confirmation",
        deploy: { runId: 41 },
      }),
    ).toContain("deploy 41")
    expect(DeployPresenter.deploysList([]).text).toContain("Não achei deploys")
  })

  it("help lists the seven commands", () => {
    for (const command of [
      "/corrigir",
      "/novo",
      "/cancelar",
      "/status",
      "/historico",
      "/rollback",
    ]) {
      expect(HelpPresenter.help()).toContain(command)
    }
    expect(HelpPresenter.help()).toContain("oncall-agent")
  })
})
