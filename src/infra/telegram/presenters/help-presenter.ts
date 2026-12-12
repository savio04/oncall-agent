/** pt-BR texts for help, pairing and generic notices. */
export class HelpPresenter {
  static help() {
    return [
      "Sou o oncall-agent. Me pergunte sobre bugs e erros do seu projeto (só leitura por enquanto).",
      "",
      "/corrigir <o que consertar> — o agente propõe uma correção; você aprova antes de virar PR",
      "/novo — começa uma conversa nova neste tópico",
      "/cancelar — interrompe o que estou fazendo",
      "/status — sessão, gasto de hoje e último deploy",
      "/historico — últimas ações que fiz",
      "/rollback — volta para um deploy anterior",
    ].join("\n")
  }

  static paired() {
    return `Pareado! Agora só você pode falar comigo.\n\n${HelpPresenter.help()}`
  }

  static unknownCommand() {
    return "Não conheço esse comando. Use /start para ver os disponíveis."
  }

  static textOnly() {
    return "Por enquanto só entendo texto."
  }

  static newSession() {
    return "Conversa nova iniciada neste tópico."
  }

  static fixNeedsInstruction() {
    return "Diga o que consertar: /corrigir <descrição do problema>."
  }

  static cancelled(wasRunning: boolean) {
    return wasRunning ? "Cancelado." : "Não há nada em andamento aqui."
  }
}
