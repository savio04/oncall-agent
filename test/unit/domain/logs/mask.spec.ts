import { describe, expect, it } from "vitest"
import { mask } from "@/domain/logs/application/services/mask"

// Synthetic values. CPF 529.982.247-25 and CNPJ 11.222.333/0001-81 have valid check digits.
const logText = [
  "2026-12-09T10:00:01Z ERROR checkout failed user=ana.silva@example.com cpf=529.982.247-25",
  "2026-12-09T10:00:02Z INFO  cnpj 11.222.333/0001-81 paid",
  "Authorization: Bearer abc123def456ghi789",
  "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV",
  "db postgres://admin:S3nh4Forte@db.interno:5432/app",
  "SENHA=minhasenha123 api_key: sk-ant-api03-AAAAAAAAAAAAAAAAAAAA",
  "gh ghp_abcdefghijklmnopqrstuvwxyz0123456789",
  "tg 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0",
].join("\n")

describe("mask", () => {
  const output = mask(logText)

  it("removes e-mail, CPF, CNPJ, tokens, JWT, password and URL credentials", () => {
    for (const secret of [
      "ana.silva@example.com",
      "529.982.247-25",
      "11.222.333/0001-81",
      "abc123def456ghi789",
      "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV",
      "S3nh4Forte",
      "minhasenha123",
      "AAAAAAAAAAAAAAAAAAAA",
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0",
    ]) {
      expect(output).not.toContain(secret)
    }
  })

  it("replaces with markers and keeps the rest of the line readable", () => {
    expect(output).toContain("[EMAIL]")
    expect(output).toContain("[CPF]")
    expect(output).toContain("[CNPJ]")
    expect(output).toContain("[TOKEN]")
    expect(output).toContain("postgres://[CREDENTIAL]@db.interno:5432/app")
    expect(output).toContain("ERROR checkout failed")
  })

  it("masks digit-only CPF and CNPJ only when the check digit is valid", () => {
    expect(mask("cliente 52998224725 ok")).toBe("cliente [CPF] ok")
    expect(mask("empresa 11222333000181 ok")).toBe("empresa [CNPJ] ok")
    // any long number (e.g. timestamp/id) must not be treated as a CPF
    expect(mask("ts=12345678901 id=1700000000000")).toBe(
      "ts=12345678901 id=1700000000000",
    )
  })

  it("masks a private key block", () => {
    const pem =
      "x -----BEGIN RSA PRIVATE KEY-----\nMIIEabc\ndef\n-----END RSA PRIVATE KEY----- y"

    expect(mask(pem)).toBe("x [TOKEN] y")
  })

  it("does not change text without sensitive data", () => {
    const clean = "2026-12-09T10:00:00Z WARN timeout in /api/orders (3 retries)"

    expect(mask(clean)).toBe(clean)
  })

  it("is idempotent", () => {
    expect(mask(output)).toBe(output)
  })
})
