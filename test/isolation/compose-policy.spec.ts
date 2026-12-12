// Security invariants of docker-compose.yaml (container isolation), checkable without Docker.
// They guard the separation of powers: a slip in the compose file would reopen what the design closes.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"

interface Service {
  user?: string
  read_only?: boolean
  cap_drop?: string[]
  security_opt?: string[]
  privileged?: boolean
  network_mode?: string
  ports?: unknown[]
  networks?: string[]
  volumes?: string[]
  environment?: Record<string, string>
  mem_limit?: string
  build?: { target?: string }
}

const compose = parse(
  readFileSync(resolve(process.cwd(), "docker-compose.yaml"), "utf8"),
  { merge: true },
) as {
  name?: string
  services: Record<string, Service>
  networks: Record<string, { internal?: boolean } | null>
  volumes?: Record<string, unknown>
}
const services = Object.entries(compose.services)
const variables = (service: string) =>
  Object.keys(compose.services[service]!.environment ?? {})
const mounts = (service: string) => compose.services[service]!.volumes ?? []

describe("docker-compose.yaml: separation of powers", () => {
  it("is named oncall-agent and has exactly the three expected services", () => {
    expect(compose.name).toBe("oncall-agent")
    expect(Object.keys(compose.services).sort()).toEqual([
      "bot",
      "logs-mcp",
      "worker",
    ])
  })

  it("gives the worker (agent) no Telegram or GitHub credential", () => {
    expect(
      variables("worker").filter((key) => /TELEGRAM|GITHUB/.test(key)),
    ).toEqual([])
    expect(variables("worker")).toContain("LLM_API_KEY")
    expect(variables("worker")).toContain("LLM_PROVIDER")
  })

  it("gives the bot no LLM key and logs-mcp no secret at all", () => {
    expect(variables("bot").filter((key) => key.startsWith("LLM_"))).toEqual([])
    expect(variables("bot")).not.toContain("LLM_API_KEY")
    expect(
      variables("logs-mcp").filter((key) =>
        /KEY|TOKEN|SECRET|PASSWORD/.test(key),
      ),
    ).toEqual([])
  })

  it("uses DATA_DIR, not the old BOMBEIRO_DATA_DIR", () => {
    expect(variables("bot")).toContain("DATA_DIR")
    for (const [, service] of services) {
      expect(Object.keys(service.environment ?? {})).not.toContain(
        "BOMBEIRO_DATA_DIR",
      )
    }
  })

  it("writes no secret in the file (only ${...} references)", () => {
    for (const [name, service] of services) {
      for (const [key, value] of Object.entries(service.environment ?? {})) {
        if (/KEY|TOKEN|SECRET|PASSWORD/.test(key)) {
          expect(value, `${name}.${key}`).toMatch(/^\$\{/)
        }
      }
    }
  })
})

describe("docker-compose.yaml: isolation", () => {
  it.each(services)(
    "%s runs non-root, read-only and without privileges",
    (_name, service) => {
      expect(service.user).toBe("1000:1000")
      expect(service.read_only).toBe(true)
      expect(service.cap_drop).toContain("ALL")
      expect(service.security_opt).toContain("no-new-privileges:true")
      expect(service.privileged).toBeUndefined()
      expect(service.network_mode).toBeUndefined()
    },
  )

  it.each(services)("%s has a memory cap", (_name, service) => {
    expect(service.mem_limit).toMatch(/^\d+[mg]$/)
  })

  it("publishes no port on the host", () => {
    for (const [name, service] of services) {
      expect(service.ports, name).toBeUndefined()
    }
  })

  it("mounts the repository and the logs read-only, and only where needed", () => {
    const only = (service: string, target: string) =>
      mounts(service).filter((mount) => mount.includes(`:${target}`))

    for (const mount of [
      ...only("worker", "/repo"),
      ...only("bot", "/repo"),
      ...only("logs-mcp", "/logs"),
    ]) {
      expect(mount).toMatch(/:ro$/)
    }

    expect(only("worker", "/repo")).toHaveLength(1)
    expect(only("logs-mcp", "/logs")).toHaveLength(1)
    // the whole folder is mounted (pm2 writes many files); logs-mcp scans it
    expect(only("logs-mcp", "/logs")[0]).toMatch(
      /^\$\{LOGS_HOST_DIR:\?[^}]*\}:\/logs:ro$/,
    )
    expect(compose.services["logs-mcp"]!.environment).toMatchObject({
      LOGS_DIR: "/logs",
    })
    expect(variables("logs-mcp")).not.toContain("LOG_SOURCES")
    // the agent never sees raw logs; logs-mcp never sees the repository
    expect(mounts("worker").some((mount) => mount.includes("/logs"))).toBe(
      false,
    )
    expect(mounts("logs-mcp").some((mount) => mount.includes("/repo"))).toBe(
      false,
    )
  })

  it("keeps worker sessions in the worker-data volume at /data, not shared with the bot", () => {
    expect(mounts("worker")).toContain("worker-data:/data")
    expect(mounts("bot")).not.toContain("worker-data:/data")
    expect(mounts("bot")).toContain("data:/data")
    expect(Object.keys(compose.volumes ?? {})).toContain("worker-data")
    expect(Object.keys(compose.volumes ?? {})).not.toContain("claude-home")
  })

  it("mounts neither the Docker socket nor the host root", () => {
    for (const [name, service] of services) {
      for (const mount of service.volumes ?? []) {
        expect(mount, name).not.toMatch(/docker\.sock/)
        expect(mount, name).not.toMatch(/^\/:|^\/[^/]*:\/?host/)
      }
    }
  })

  it("keeps logs-mcp off the internet; the internal network is closed", () => {
    expect(compose.services["logs-mcp"]!.networks).toEqual(["internal"])
    expect(compose.networks.internal?.internal).toBe(true)
  })
})
