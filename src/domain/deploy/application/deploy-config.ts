/** Token "DeployConfig". Without `workflow`, publishing only merges. */
export interface DeployConfig {
  workflow?: string
  baseBranch: string
}
