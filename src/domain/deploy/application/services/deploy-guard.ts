/** Token "DeployGuard": one deploy or rollback at a time. */
export class DeployGuard {
  private busy = false

  tryAcquire() {
    if (this.busy) return false
    this.busy = true
    return true
  }

  release() {
    this.busy = false
  }
}
