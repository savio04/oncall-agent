export const auditActions = {
  proposalCreated: "proposal_created",
  proposalApproved: "proposal_approved",
  proposalRejected: "proposal_rejected",
  proposalStale: "proposal_stale",
  baseMoved: "base_moved",
  pushed: "pushed",
  prOpened: "pr_opened",
  publishFailed: "publish_failed",
  merged: "merged",
  mergeFailed: "merge_failed",
  deployDispatched: "deploy_dispatched",
  deploySuccess: "deploy_success",
  deployFailed: "deploy_failed",
  deployTimedOut: "deploy_timed_out",
  rollbackStarted: "rollback_started",
  rollbackSuccess: "rollback_success",
  rollbackFailed: "rollback_failed",
} as const

/** Outcomes of a deploy/rollback, used by the status summary. */
export const deployOutcomeActions: string[] = [
  auditActions.deploySuccess,
  auditActions.deployFailed,
  auditActions.deployTimedOut,
  auditActions.rollbackSuccess,
  auditActions.rollbackFailed,
]
