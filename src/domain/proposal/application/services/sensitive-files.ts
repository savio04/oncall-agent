/** Stable reason codes; the Telegram presenter maps them to user-facing text. */
export type BlockReason =
  | "invalid_control_characters"
  | "outside_repository"
  | "git_internal"
  | "git_attributes"
  | "cloud_or_ssh_credentials"
  | "env_secrets"
  | "secret_key_or_certificate"
  | "ssh_key"
  | "package_manager_credentials"
  | "credentials_file"
  | "secrets_file"
  | "service_account_key"
  | "password_file"

export type FlagReason =
  | "ci_config"
  | "lockfile"
  | "container_config"
  | "package_manifest"
  | "submodules"
  | "env_template"
  | "symlink"

export interface Finding<Reason extends string = string> {
  file: string
  reason: Reason
}

export interface FileAnalysis {
  blocked: Finding<BlockReason>[]
  flagged: Finding<FlagReason>[]
}

const envTemplates = new Set([".env.example", ".env.sample", ".env.template"])
const lockfiles = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "go.sum",
  "cargo.lock",
  "poetry.lock",
  "gemfile.lock",
  "composer.lock",
])
const secretExtensions = [".pem", ".key", ".p12", ".pfx", ".keystore"]
const secretFiles = new Set([".npmrc", ".pypirc", ".netrc"])
const sshKeys = ["id_rsa", "id_ed25519", "id_ecdsa"]

// eslint-disable-next-line no-control-regex
const controlCharacters = /[\u0000-\u001f\u007f-\u009f]/

/**
 * Normalizes for comparison: NFKC (not just NFC) on purpose, since it folds
 * full-width letters (`Ｅnv`) so it only blocks more, never less; lowercase;
 * `\` becomes `/`; resolves `.` and `..`. Returns the path components, or a
 * block reason if the path is invalid or escapes the root.
 */
function normalize(
  file: string,
): { parts: string[] } | { reason: BlockReason } {
  const raw = file.normalize("NFKC")
  if (controlCharacters.test(raw))
    return { reason: "invalid_control_characters" }
  const path = raw.toLowerCase().replaceAll("\\", "/")
  if (path.startsWith("/") || /^[a-z]:/.test(path)) {
    return { reason: "outside_repository" }
  }
  const parts: string[] = []
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue
    if (part !== "..") parts.push(part)
    else if (parts.pop() === undefined) return { reason: "outside_repository" }
  }

  return { parts }
}

function blockReason(parts: string[]): BlockReason | undefined {
  const name = parts.at(-1)!
  if (parts.includes(".git")) return "git_internal"
  if (name === ".gitattributes") return "git_attributes"
  if (parts.includes(".aws") || parts.includes(".ssh")) {
    return "cloud_or_ssh_credentials"
  }
  if (
    (name === ".env" || name.startsWith(".env.")) &&
    !envTemplates.has(name)
  ) {
    return "env_secrets"
  }
  if (secretExtensions.some((extension) => name.endsWith(extension))) {
    return "secret_key_or_certificate"
  }
  if (sshKeys.some((prefix) => name.startsWith(prefix))) return "ssh_key"
  if (secretFiles.has(name)) return "package_manager_credentials"
  if (name.startsWith("credentials")) return "credentials_file"
  if (/^secrets\.(ya?ml|json|toml)$/.test(name)) return "secrets_file"
  if (/^service[-_]?account.*\.json$/.test(name)) return "service_account_key"
  if (name === ".htpasswd" || name === ".git-credentials")
    return "password_file"
  if (name.endsWith(".secret") || name.endsWith(".secrets"))
    return "secrets_file"

  return undefined
}

function flagReason(parts: string[]): FlagReason | undefined {
  const name = parts.at(-1)!
  const path = `/${parts.join("/")}`
  if (
    path.includes("/.github/workflows/") ||
    parts.includes(".circleci") ||
    name === ".gitlab-ci.yml" ||
    name === "jenkinsfile"
  ) {
    return "ci_config"
  }
  if (lockfiles.has(name)) return "lockfile"
  if (
    name.startsWith("dockerfile") ||
    name.startsWith("docker-compose") ||
    /^compose.*\.ya?ml$/.test(name)
  ) {
    return "container_config"
  }
  if (name === "package.json") return "package_manifest"
  if (name === ".gitmodules") return "submodules"
  if (envTemplates.has(name)) return "env_template"

  return undefined
}

/**
 * Splits changed paths (relative to the root, as `git diff` prints them) into
 * blocked (the proposal cannot be approved) and flagged (highlighted but
 * approvable). Block wins over flag; no duplicates (by normalized path);
 * input order is kept. Paths matching no rule do not appear.
 */
export function analyzeFiles(files: string[]): FileAnalysis {
  const blocked: FileAnalysis["blocked"] = []
  const flagged: FileAnalysis["flagged"] = []
  const seen = new Set<string>()
  for (const file of files) {
    const normalized = normalize(file)
    const key = "parts" in normalized ? normalized.parts.join("/") : `\0${file}`
    if ("parts" in normalized && normalized.parts.length === 0) continue // the root itself
    if (seen.has(key)) continue
    seen.add(key)
    const reason =
      "reason" in normalized ? normalized.reason : blockReason(normalized.parts)
    if (reason) {
      blocked.push({ file, reason })
      continue
    }
    const flag = flagReason((normalized as { parts: string[] }).parts)
    if (flag) flagged.push({ file, reason: flag })
  }

  return { blocked, flagged }
}

/**
 * Changed files that are symbolic links (mode 120000), read from the diff
 * itself. The path guard is pure and does not resolve symlinks, so a new link
 * pointing outside the repo must be shown to the owner.
 */
export function findSymlinks(diff: string): string[] {
  const found: string[] = []
  for (const block of diff.split(/^(?=diff --git )/m)) {
    if (!block.startsWith("diff --git ")) continue
    const lines = block.split("\n")
    const isLink = lines.some(
      (line) =>
        /^(new file mode|deleted file mode|old mode|new mode) 120000$/.test(
          line,
        ) || /^index \w+\.\.\w+ 120000$/.test(line),
    )
    if (!isLink) continue
    const rest = lines[0]!.slice("diff --git ".length) // "a/P b/P", same P on both sides
    const length = (rest.length - 5) / 2
    found.push(
      Number.isInteger(length) && rest.startsWith("a/")
        ? rest.slice(2, 2 + length)
        : "(path with special characters)",
    )
  }

  return found
}
