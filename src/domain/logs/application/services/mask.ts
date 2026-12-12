// Mask applied BEFORE any log text reaches the model.
// Order matters: most specific patterns first.

const token = "[TOKEN]"

function isValidCpf(digits: string) {
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false

  for (const length of [9, 10]) {
    let sum = 0

    for (let index = 0; index < length; index++) {
      sum += Number(digits[index]) * (length + 1 - index)
    }

    const check = ((sum * 10) % 11) % 10

    if (check !== Number(digits[length])) return false
  }

  return true
}

function isValidCnpj(digits: string) {
  if (digits.length !== 14 || /^(\d)\1{13}$/.test(digits)) return false

  for (const length of [12, 13]) {
    const weights =
      length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    const sum = weights.reduce(
      (accumulator, weight, index) =>
        accumulator + weight * Number(digits[index]),
      0,
    )
    const remainder = sum % 11
    const check = remainder < 2 ? 0 : 11 - remainder

    if (check !== Number(digits[length])) return false
  }

  return true
}

export function mask(text: string): string {
  return (
    text
      // private key blocks
      .replace(
        /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
        token,
      )
      // user:password in URL
      .replace(
        /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi,
        "$1[CREDENTIAL]@",
      )
      // JWT
      .replace(/\beyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]{5,}/g, token)
      // known keys (Anthropic/OpenAI, GitHub, Slack, AWS, Telegram)
      .replace(/\bsk-(?:ant-)?[A-Za-z0-9_-]{16,}/g, token)
      .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, token)
      .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}/g, token)
      .replace(/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, token)
      .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, token)
      .replace(/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g, token)
      // Authorization / Bearer header
      .replace(
        /\b(Authorization\s*[:=]\s*)(?:Bearer|Basic|Token)?\s*[^\s,;"']+/gi,
        `$1${token}`,
      )
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, `Bearer ${token}`)
      // key=value with a sensitive name
      .replace(
        /\b((?:password|passwd|pwd|senha|secret|segredo|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["']?)([^\s"',;&]+)/gi,
        `$1${token}`,
      )
      // e-mail
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[EMAIL]")
      // CNPJ: formatted always; digits only when the check digits match
      .replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, "[CNPJ]")
      .replace(/(?<![\d.])\d{14}(?![\d])/g, (match) =>
        isValidCnpj(match) ? "[CNPJ]" : match,
      )
      // CPF: formatted always; digits only when the check digits match
      .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, "[CPF]")
      .replace(/(?<![\d.])\d{11}(?![\d])/g, (match) =>
        isValidCpf(match) ? "[CPF]" : match,
      )
  )
}
