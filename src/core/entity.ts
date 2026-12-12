import { randomUUID } from "node:crypto"

export abstract class Entity<Props> {
  protected props: Props
  private readonly _id: string

  protected constructor(props: Props, id?: string) {
    this.props = props
    this._id = id ?? randomUUID()
  }

  get id() {
    return this._id
  }

  toRecord() {
    return { id: this._id, ...this.props }
  }
}
