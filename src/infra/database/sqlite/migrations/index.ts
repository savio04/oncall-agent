import { Migration } from "../migrator"
import { createInitialSchema } from "./0001-create-initial-schema"

export const migrations: Migration[] = [createInitialSchema]
