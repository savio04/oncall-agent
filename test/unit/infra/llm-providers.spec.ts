import { afterEach, describe, expect, it } from "vitest"

import { AppError } from "@/core/errors/app-error"
import {
  LlmMessage,
  LlmRequest,
} from "@/domain/agent/application/gateways/llm-provider"
import { AnthropicProvider } from "@/infra/worker/providers/anthropic-provider"
import { createLlmProvider } from "@/infra/worker/providers/create-llm-provider"
import { OpenAiProvider } from "@/infra/worker/providers/openai-provider"

import {
  anthropicReply,
  openAiReply,
  startFakeLlmServer,
} from "../../helpers/fake-llm-server"

const key = "sk-test-SECRET-KEY-123"
const messages: LlmMessage[] = [
  { role: "user", text: "why 500?" },
  {
    role: "assistant",
    text: "let me look",
    toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.ts" } }],
  },
  {
    role: "tool",
    results: [
      { callId: "c1", name: "read_file", content: "file body", isError: false },
    ],
  },
]
const request = (signal = new AbortController().signal): LlmRequest => ({
  system: "be brief",
  messages,
  tools: [
    {
      name: "read_file",
      description: "reads",
      parameters: { type: "object", properties: {} },
    },
  ],
  maxOutputTokens: 1000,
  signal,
})

type Server = Awaited<ReturnType<typeof startFakeLlmServer>>
let server: Server

afterEach(async () => {
  await server?.close()
})

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)

    return (error as AppError).code
  }

  throw new Error("did not throw")
}

describe("OpenAiProvider", () => {
  const make = (extra = {}) =>
    new OpenAiProvider({
      apiKey: key,
      model: "gpt-x",
      baseUrl: server.url,
      backoffMs: 1,
      ...extra,
    })

  it("sends Chat Completions with tools, tool_calls and tool role messages", async () => {
    server = await startFakeLlmServer(() => openAiReply({ content: "done" }))
    await make().complete(request())
    const sent = server.requests[0]!
    const body = sent.body as Record<string, unknown>

    expect(sent.method).toBe("POST")
    expect(sent.url).toBe("/v1/chat/completions")
    expect(sent.headers.authorization).toBe(`Bearer ${key}`)
    expect(body.model).toBe("gpt-x")
    expect(body.max_completion_tokens).toBe(1000)
    expect(body.tools).toEqual([
      {
        type: "function",
        function: {
          name: "read_file",
          description: "reads",
          parameters: { type: "object", properties: {} },
        },
      },
    ])
    expect(body.messages).toEqual([
      { role: "system", content: "be brief" },
      { role: "user", content: "why 500?" },
      {
        role: "assistant",
        content: "let me look",
        tool_calls: [
          {
            id: "c1",
            type: "function",
            function: { name: "read_file", arguments: '{"path":"a.ts"}' },
          },
        ],
      },
      { role: "tool", tool_call_id: "c1", content: "file body" },
    ])
    expect(sent.rawBody).not.toContain(key) // only the header carries it
  })

  it("parses text, usage and the end stop reason", async () => {
    server = await startFakeLlmServer(() => openAiReply({ content: "answer" }))

    expect(await make().complete(request())).toEqual({
      text: "answer",
      toolCalls: [],
      usage: { inputTokens: 100, outputTokens: 50 },
      stopReason: "end",
    })
  })

  it("parses tool calls (arguments JSON) as tool_use; bad arguments become {}", async () => {
    server = await startFakeLlmServer(() =>
      openAiReply(
        {
          content: null,
          tool_calls: [
            {
              id: "t1",
              type: "function",
              function: { name: "grep", arguments: '{"pattern":"x"}' },
            },
            {
              id: "t2",
              type: "function",
              function: { name: "glob", arguments: "{oops" },
            },
          ],
        },
        "tool_calls",
      ),
    )
    const response = await make().complete(request())

    expect(response.stopReason).toBe("tool_use")
    expect(response.text).toBe("")
    expect(response.toolCalls).toEqual([
      { id: "t1", name: "grep", arguments: { pattern: "x" } },
      { id: "t2", name: "glob", arguments: {} },
    ])
  })

  it("maps finish_reason length to max_tokens", async () => {
    server = await startFakeLlmServer(() =>
      openAiReply({ content: "cut" }, "length"),
    )

    expect((await make().complete(request())).stopReason).toBe("max_tokens")
  })

  it("maps HTTP errors to codes and never leaks the key", async () => {
    const cases: [number, string][] = [
      [401, "LLM_AUTH_FAILED"],
      [403, "LLM_AUTH_FAILED"],
      [400, "LLM_REQUEST_REJECTED"],
      [404, "LLM_REQUEST_REJECTED"],
    ]

    for (const [status, code] of cases) {
      server = await startFakeLlmServer(() => ({
        status,
        body: { error: { message: `bad key ${key} sent` } },
      }))
      let caught: unknown

      try {
        await make().complete(request())
      } catch (error) {
        caught = error
      }

      expect(caught, String(status)).toBeInstanceOf(AppError)
      expect((caught as AppError).code).toBe(code)
      expect(server.requests).toHaveLength(1) // no retry
      expect(JSON.stringify(caught)).not.toContain(key)
      expect((caught as AppError).message).not.toContain(key)
      expect(JSON.stringify((caught as AppError).details)).toContain(
        "[redacted]",
      )
      await server.close()
    }
  })

  it("retries 429 and 5xx with backoff, then succeeds", async () => {
    server = await startFakeLlmServer((_request, index) =>
      index === 0
        ? { status: 429, body: { error: { message: "slow down" } } }
        : index === 1
          ? { status: 503, body: "oops" }
          : openAiReply({ content: "finally" }),
    )

    expect((await make().complete(request())).text).toBe("finally")
    expect(server.requests).toHaveLength(3)
  })

  it("gives up after the bounded retries", async () => {
    server = await startFakeLlmServer(() => ({
      status: 429,
      body: { error: { message: "no" } },
    }))

    expect(await codeOf(make().complete(request()))).toBe("LLM_RATE_LIMITED")
    expect(server.requests).toHaveLength(3) // 1 + 2 retries
    await server.close()

    server = await startFakeLlmServer(() => ({ status: 500, body: "x" }))

    expect(await codeOf(make().complete(request()))).toBe("LLM_UNAVAILABLE")
  })

  it("network failure is LLM_UNAVAILABLE", async () => {
    server = await startFakeLlmServer(() => openAiReply({ content: "x" }))
    const provider = make({ baseUrl: "http://127.0.0.1:1", retries: 0 })

    expect(await codeOf(provider.complete(request()))).toBe("LLM_UNAVAILABLE")
  })

  it("an answer without choices is LLM_BAD_RESPONSE", async () => {
    server = await startFakeLlmServer(() => ({ body: { choices: [] } }))

    expect(await codeOf(make().complete(request()))).toBe("LLM_BAD_RESPONSE")
  })

  it("aborting the signal rejects the call", async () => {
    server = await startFakeLlmServer(
      () => new Promise(() => {}), // never answers
    )
    const abort = new AbortController()
    const pending = make().complete(request(abort.signal))
    setTimeout(() => abort.abort(), 50)

    await expect(pending).rejects.toThrow()
    expect(abort.signal.aborted).toBe(true)
  })
})

describe("AnthropicProvider", () => {
  const make = (extra = {}) =>
    new AnthropicProvider({
      apiKey: key,
      model: "claude-x",
      baseUrl: server.url,
      backoffMs: 1,
      ...extra,
    })

  it("sends Messages with x-api-key, version header, tools, tool_use and tool_result blocks", async () => {
    server = await startFakeLlmServer(() =>
      anthropicReply([{ type: "text", text: "done" }]),
    )
    await make().complete(request())
    const sent = server.requests[0]!
    const body = sent.body as Record<string, unknown>

    expect(sent.url).toBe("/v1/messages")
    expect(sent.headers["x-api-key"]).toBe(key)
    expect(sent.headers["anthropic-version"]).toBe("2023-06-01")
    expect(sent.headers.authorization).toBeUndefined()
    expect(body.model).toBe("claude-x")
    expect(body.max_tokens).toBe(1000)
    expect(body.system).toBe("be brief")
    expect(body.tools).toEqual([
      {
        name: "read_file",
        description: "reads",
        input_schema: { type: "object", properties: {} },
      },
    ])
    expect(body.messages).toEqual([
      { role: "user", content: "why 500?" },
      {
        role: "assistant",
        content: [
          { type: "text", text: "let me look" },
          {
            type: "tool_use",
            id: "c1",
            name: "read_file",
            input: { path: "a.ts" },
          },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "c1", content: "file body" },
        ],
      },
    ])
    expect(sent.rawBody).not.toContain(key)
  })

  it("flags error tool results with is_error", async () => {
    server = await startFakeLlmServer(() =>
      anthropicReply([{ type: "text", text: "x" }]),
    )
    await make().complete({
      ...request(),
      messages: [
        { role: "user", text: "q" },
        {
          role: "assistant",
          text: "",
          toolCalls: [{ id: "c", name: "grep", arguments: {} }],
        },
        {
          role: "tool",
          results: [
            { callId: "c", name: "grep", content: "no", isError: true },
          ],
        },
      ],
    })
    const sent = server.requests[0]!.body as {
      messages: { content: unknown }[]
    }

    expect(sent.messages[1]!.content).toEqual([
      { type: "tool_use", id: "c", name: "grep", input: {} },
    ]) // no empty text block
    expect(sent.messages[2]!.content).toEqual([
      { type: "tool_result", tool_use_id: "c", content: "no", is_error: true },
    ])
  })

  it("parses text blocks, tool_use blocks, usage and stop reasons", async () => {
    server = await startFakeLlmServer(() =>
      anthropicReply(
        [
          { type: "text", text: "looking" },
          {
            type: "tool_use",
            id: "tu1",
            name: "glob",
            input: { pattern: "*" },
          },
        ],
        "tool_use",
      ),
    )

    expect(await make().complete(request())).toEqual({
      text: "looking",
      toolCalls: [{ id: "tu1", name: "glob", arguments: { pattern: "*" } }],
      usage: { inputTokens: 100, outputTokens: 50 },
      stopReason: "tool_use",
    })
    await server.close()

    server = await startFakeLlmServer(() =>
      anthropicReply([{ type: "text", text: "cut" }], "max_tokens"),
    )

    expect((await make().complete(request())).stopReason).toBe("max_tokens")
    await server.close()

    server = await startFakeLlmServer(() =>
      anthropicReply([{ type: "text", text: "ok" }], "end_turn"),
    )

    expect((await make().complete(request())).stopReason).toBe("end")
  })

  it("counts cache tokens as input", async () => {
    server = await startFakeLlmServer(() => ({
      body: {
        content: [{ type: "text", text: "x" }],
        stop_reason: "end_turn",
        usage: {
          input_tokens: 10,
          cache_creation_input_tokens: 5,
          cache_read_input_tokens: 20,
          output_tokens: 3,
        },
      },
    }))

    expect((await make().complete(request())).usage).toEqual({
      inputTokens: 35,
      outputTokens: 3,
    })
  })

  it("maps errors and never leaks the key; retries 429/5xx only", async () => {
    server = await startFakeLlmServer(() => ({
      status: 401,
      body: { error: { message: `invalid x-api-key ${key}` } },
    }))
    let caught: unknown

    try {
      await make().complete(request())
    } catch (error) {
      caught = error
    }

    expect((caught as AppError).code).toBe("LLM_AUTH_FAILED")
    expect(JSON.stringify(caught)).not.toContain(key)
    expect(server.requests).toHaveLength(1)
    await server.close()

    server = await startFakeLlmServer((_request, index) =>
      index === 0
        ? { status: 529, body: { error: { message: "overloaded" } } }
        : anthropicReply([{ type: "text", text: "back" }]),
    )

    expect((await make().complete(request())).text).toBe("back")
    expect(server.requests).toHaveLength(2)
  })

  it("an answer without content is LLM_BAD_RESPONSE", async () => {
    server = await startFakeLlmServer(() => ({ body: { stop_reason: "x" } }))

    expect(await codeOf(make().complete(request()))).toBe("LLM_BAD_RESPONSE")
  })
})

describe("createLlmProvider", () => {
  it("builds the adapter for the provider name", () => {
    const options = { apiKey: "k", model: "m" }

    expect(createLlmProvider("openai", options)).toBeInstanceOf(OpenAiProvider)
    expect(createLlmProvider("anthropic", options)).toBeInstanceOf(
      AnthropicProvider,
    )
  })
})
