/** Proposal-module error codes. Never change an existing string. */
export const proposalErrorCodes = {
  invalidSlug: "INVALID_SLUG",
  repositoryNotConfigured: "REPOSITORY_NOT_CONFIGURED",
  workspaceIntegrityFailed: "WORKSPACE_INTEGRITY_FAILED",
  workspacePathRefused: "WORKSPACE_PATH_REFUSED",
  invalidBranch: "INVALID_BRANCH",
  invalidRemote: "INVALID_REMOTE",
  invalidRepository: "INVALID_REPOSITORY",
  gitPushFailed: "GIT_PUSH_FAILED",
  githubUnauthorized: "GITHUB_UNAUTHORIZED",
  githubForbidden: "GITHUB_FORBIDDEN",
  githubNotFound: "GITHUB_NOT_FOUND",
  githubUnprocessable: "GITHUB_UNPROCESSABLE",
  githubRequestFailed: "GITHUB_REQUEST_FAILED",
  publishFailed: "PUBLISH_FAILED",
} as const
