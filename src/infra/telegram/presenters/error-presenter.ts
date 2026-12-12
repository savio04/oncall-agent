import { deployErrorCodes as deploy } from "@/domain/deploy/application/deploy-error-codes"
import { proposalErrorCodes as proposal } from "@/domain/proposal/application/proposal-error-codes"

export interface PresentableError {
  code: string
  message: string
  details?: Record<string, unknown>
}

type Details = Record<string, unknown> | undefined

const text = (value: unknown) => String(value ?? "")

const messages: Record<string, (details: Details, message: string) => string> =
  {
    [proposal.githubUnauthorized]: () =>
      "GitHub recusou o token (401): token inválido ou expirado.",
    [proposal.githubForbidden]: () =>
      "GitHub negou a operação (403): o token não tem permissão de Pull requests no repositório ou há limite de uso.",
    [proposal.githubNotFound]: () =>
      "GitHub não achou o repositório (404): confira o nome ou se o token tem acesso a ele.",
    [proposal.githubUnprocessable]: () =>
      "GitHub recusou o PR (422): confira se a branch existe no remoto, se há diferença para a base e se o PR já não existe.",
    [proposal.gitPushFailed]: (details, message) =>
      `Falha no git push: ${text(details?.stderr ?? message)}`,
    [proposal.invalidBranch]: (details) =>
      `Recusado: a branch "${text(details?.branch)}" não segue o padrão oncall/...`,
    [proposal.invalidRemote]: () => "Recusado: remoto inválido.",
    [proposal.invalidRepository]: (details) =>
      `Repositório inválido: "${text(details?.repository)}". Use dono/nome.`,
    [proposal.workspaceIntegrityFailed]: (_details, message) =>
      `Integridade do clone: ${message}`,
    [proposal.workspacePathRefused]: (_details, message) =>
      `Recusado: ${message}`,
    [proposal.invalidSlug]: () =>
      "Slug inválido: não sobrou nenhum caractere permitido.",
    [proposal.repositoryNotConfigured]: () =>
      "O repositório do projeto não está configurado (REPO_PATH).",
    [proposal.publishFailed]: (_details, message) => message,

    [deploy.workflowNotConfigured]: () =>
      "Não há workflow de deploy configurado (DEPLOY_WORKFLOW); não consigo fazer rollback por aqui.",
    [deploy.invalidRepository]: (details) =>
      `Repositório inválido: "${text(details?.repo)}". Use dono/nome.`,
    [deploy.invalidPullRequestNumber]: () => "Número de PR inválido.",
    [deploy.invalidHeadSha]: () => "headSha inválido.",
    [deploy.invalidWorkflow]: (details) =>
      `Workflow inválido: "${text(details?.workflow)}". Use o nome do arquivo (deploy.yml).`,
    [deploy.invalidRef]: (details) => `Ref inválida: "${text(details?.ref)}".`,
    [deploy.invalidRunId]: () => "Botão inválido.",
    [deploy.tokenRejected]: () =>
      "GitHub recusou o token (401): token inválido ou expirado.",
    [deploy.mergeForbidden]: (details) =>
      `GitHub negou o merge (403): o token não tem permissão de merge. ${text(details?.link)}`.trim(),
    [deploy.pullRequestNotFound]: () =>
      "GitHub não achou o PR ou o repositório (404).",
    [deploy.mergeNotAllowed]: (details) =>
      `O GitHub não deixou fazer o merge (checks pendentes, revisão obrigatória ou conflito). Veja o motivo em ${text(details?.link)}`.trim(),
    [deploy.mergeShaMismatch]: (details) =>
      `O PR recebeu outro commit depois da aprovação; o merge foi recusado. ${text(details?.link)}`.trim(),
    [deploy.mergeRejected]: (details) =>
      `O GitHub recusou o merge (422). Veja ${text(details?.link)}`.trim(),
    [deploy.dispatchForbidden]: () =>
      "GitHub negou o disparo (403): o token precisa da permissão Actions: write.",
    [deploy.workflowNotFound]: (details) =>
      details?.operation === "dispatch"
        ? "Workflow ou repositório não encontrado (404). O workflow precisa existir na branch e aceitar workflow_dispatch."
        : "Workflow ou repositório não encontrado (404).",
    [deploy.dispatchRejected]: () =>
      "O GitHub recusou o disparo (422): o workflow não aceita workflow_dispatch ou a ref não existe.",
    [deploy.runNotFound]: () => "Run não encontrado (404).",
    [deploy.deploysReadForbidden]: () =>
      "GitHub negou a leitura dos deploys (403): o token precisa de Actions: read.",
    [deploy.rerunForbidden]: () =>
      "GitHub negou o rollback (403): o token precisa de Actions: write, ou o run é antigo demais para re-executar.",
    [deploy.requestFailed]: (details, message) =>
      `Falha ao falar com o GitHub: ${text(details?.reason ?? message)}`,
    [deploy.unknown]: (_details, message) => message,
  }

/** pt-BR text for the stable error codes of the proposal and deploy modules. */
export class ErrorPresenter {
  static codes() {
    return Object.keys(messages)
  }

  static toText(error: PresentableError): string {
    const render = messages[error.code]

    return render ? render(error.details, error.message) : error.message
  }
}
