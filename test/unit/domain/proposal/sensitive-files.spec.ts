import { describe, expect, it } from "vitest"
import {
  analyzeFiles,
  findSymlinks,
} from "@/domain/proposal/application/services/sensitive-files"

const blocks = (file: string) => analyzeFiles([file]).blocked.map((a) => a.file)
const flags = (file: string) => analyzeFiles([file]).flagged.map((a) => a.file)

describe("blocked", () => {
  it.each([
    ".env",
    ".env.local",
    ".env.production",
    "app/config/.env.production",
    "cert.pem",
    "a/server.key",
    "x.p12",
    "x.pfx",
    "id_rsa",
    "id_rsa.pub",
    "keys/id_ed25519",
    "id_ecdsa_old",
    ".npmrc",
    "sub/.pypirc",
    ".netrc",
    ".aws/config",
    "home/.aws/credentials",
    ".ssh/known_hosts",
    "credentials",
    "credentials.json",
    "app.keystore",
    "secrets.yaml",
    "secrets.yml",
    "service-account.json",
    "sa/Service_Account-prod.json",
    ".htpasswd",
    "x/.git-credentials",
    "db.secret",
    "app.secrets",
    "config/secrets.json",
    "secrets.toml",
    ".git/config",
    ".git/hooks/pre-commit",
    "sub/.git/HEAD",
    ".gitattributes",
    "pkg/.gitattributes",
  ])("%s", (file) => {
    const result = analyzeFiles([file])
    expect(result.blocked).toHaveLength(1)
    expect(result.blocked[0]!.reason).not.toBe("")
    expect(result.flagged).toEqual([])
  })
})

describe("flagged", () => {
  it.each([
    ".github/workflows/ci.yml",
    ".gitlab-ci.yml",
    "Jenkinsfile",
    ".circleci/config.yml",
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "bun.lock",
    "bun.lockb",
    "go.sum",
    "Cargo.lock",
    "poetry.lock",
    "Gemfile.lock",
    "composer.lock",
    "Dockerfile",
    "api/Dockerfile.dev",
    "docker-compose.yml",
    "docker-compose.prod.yaml",
    "compose.yml",
    "compose.override.yaml",
    "package.json",
    "web/package.json",
    ".gitmodules",
    ".env.example",
    ".env.sample",
    ".env.template",
  ])("%s", (file) => {
    const result = analyzeFiles([file])
    expect(result.flagged).toHaveLength(1)
    expect(result.flagged[0]!.reason).not.toBe("")
    expect(result.blocked).toEqual([])
  })
})

describe("no findings", () => {
  it.each([
    "docs/env.md",
    "src/index.ts",
    "README.md",
    "src/keys.ts",
    "environment.ts",
    "package.jsonc",
    ".github/CODEOWNERS",
  ])("%s", (file) =>
    expect(analyzeFiles([file])).toEqual({ blocked: [], flagged: [] }),
  )

  it("an empty list yields empty lists", () => {
    expect(analyzeFiles([])).toEqual({ blocked: [], flagged: [] })
  })
})

describe("normalization (bypass attempts)", () => {
  it.each([
    "./.env",
    "a/../.env",
    "a/./b/../../.env",
    ".ENV",
    "config\\.env",
    "Id_Rsa",
    "SRC\\..\\.Git\\config",
    "//.env",
  ])("blocks %s", (file) => expect(blocks(file)).toEqual([file]))

  it("flags case and separator variations of CI config", () => {
    expect(flags(".GitHub\\Workflows\\ci.yml")).toEqual([
      ".GitHub\\Workflows\\ci.yml",
    ])
  })

  it.each([
    "../x",
    "../../etc/passwd",
    "/etc/passwd",
    "a/../../x",
    "C:\\Windows\\x",
  ])("path outside the root: %s", (file) => {
    expect(analyzeFiles([file]).blocked).toEqual([
      { file, reason: "outside_repository" },
    ])
  })

  it("blocks names with a null byte or control character", () => {
    for (const file of ["a\u0000.txt", "ok\u0000/../x", "b\nc", "d\u001be"]) {
      expect(blocks(file)).toEqual([file])
    }
  })

  it("NFKC: full-width letters and decomposed accents do not escape", () => {
    expect(blocks("\uff0eenv")).toEqual(["\uff0eenv"]) // ．env
    expect(blocks("\uff45\uff4e\uff56/../.ｅnv")).toEqual([
      "\uff45\uff4e\uff56/../.ｅnv",
    ])
  })

  it("resolves .. without leaving the root and without false positives", () => {
    expect(analyzeFiles(["a/../docs/env.md", "src/.."])).toEqual({
      blocked: [],
      flagged: [],
    })
  })
})

describe("general rules", () => {
  it("block wins over flag: a CI-looking file inside .git is only blocked", () => {
    const result = analyzeFiles([
      ".git/package.json",
      ".aws/docker-compose.yml",
    ])
    expect(result.blocked.map((a) => a.file)).toEqual([
      ".git/package.json",
      ".aws/docker-compose.yml",
    ])
    expect(result.flagged).toEqual([])
  })

  it("does not duplicate the same file, even written differently", () => {
    const result = analyzeFiles([
      ".env",
      "./.env",
      "a/../.ENV",
      "package.json",
      "./package.json",
      "../x",
      "../x",
    ])
    expect(result.blocked.map((a) => a.file)).toEqual([".env", "../x"])
    expect(result.flagged.map((a) => a.file)).toEqual(["package.json"])
  })

  it("keeps input order and returns the original path", () => {
    const input = [
      "z.pem",
      "src/a.ts",
      "yarn.lock",
      "./.env",
      "a.key",
      "Dockerfile",
    ]
    const result = analyzeFiles(input)
    expect(result.blocked.map((a) => a.file)).toEqual([
      "z.pem",
      "./.env",
      "a.key",
    ])
    expect(result.flagged.map((a) => a.file)).toEqual([
      "yarn.lock",
      "Dockerfile",
    ])
    expect(analyzeFiles(input)).toEqual(result)
  })

  it("does not change the input list", () => {
    const input = ["./.env", "a.ts"]
    analyzeFiles(input)
    expect(input).toEqual(["./.env", "a.ts"])
  })

  it("10 thousand paths in reasonable time", () => {
    const files = Array.from({ length: 10_000 }, (_, index) =>
      index % 3 === 0
        ? `src/m${index}/../m${index}/.env.${index}`
        : index % 3 === 1
          ? `pkg${index}/package.json`
          : `src/d${index}/file.ts`,
    )
    const start = performance.now()
    const result = analyzeFiles(files)
    expect(performance.now() - start).toBeLessThan(1000)
    expect(result.blocked).toHaveLength(3334)
    expect(result.flagged).toHaveLength(3333)
  })
})

describe("findSymlinks", () => {
  it("detects new, removed and changed, and ignores a regular file", () => {
    const diff = [
      "diff --git a/n b/n\nnew file mode 120000\nindex 0000000..abc 120000\n",
      "diff --git a/with space b/with space\ndeleted file mode 120000\nindex abc..0000000\n",
      "diff --git a/mod b/mod\nindex abc..def 120000\n",
      "diff --git a/normal b/normal\nindex abc..def 100644\n",
    ].join("")
    expect(findSymlinks(diff)).toEqual(["n", "with space", "mod"])
  })
})
