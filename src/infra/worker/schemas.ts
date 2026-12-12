import { z } from "zod"

const common = {
  prompt: z.string().min(1).max(20_000),
  resumeId: z.string().uuid().optional(),
  /** Can only lower the configured cap, never raise it. */
  maxBudgetUsd: z.number().positive().optional(),
}

// Strict: fields like cwd, tools or policy are rejected (the policy is decided
// here, by the mode).
export const runSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("triage"), ...common }).strict(),
  z
    .object({
      mode: z.literal("fix"),
      cloneId: z.string().regex(/^[0-9a-f]{12}$/),
      ...common,
    })
    .strict(),
])

export const cancelSchema = z.object({ runId: z.string().uuid() }).strict()
