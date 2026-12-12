# oncall-agent

> 🇧🇷 Português · 🇬🇧 [Read in English](README-en.md)

Um bot de Telegram que coloca um Claude Code headless (`claude -p`) no seu servidor para você investigar bugs de produção e publicar correções simples pelo celular.

1. **Triagem (somente leitura):** pergunte em linguagem natural ("o que aconteceu com o checkout hoje?") e receba a causa provável e os arquivos envolvidos. O agente só consegue ler código e logs mascarados.
2. **Correção com aprovação:** `/corrigir <descrição>` faz o agente trabalhar num clone isolado e te mostra um resumo e o diff com os botões **Aprovar / Recusar / Ajustar**. Aprovar faz o push de uma branch e abre um PR no GitHub.
3. **Publicar e voltar atrás:** um botão **Publicar** separado faz o merge do PR (sem nunca burlar a proteção de branch) e acompanha o workflow de CI/CD. `/rollback` re-executa um deploy anterior que deu certo.

> **Status: protótipo do M1.** Todo o código está escrito e os testes automatizados passam, mas a imagem Docker, as integrações reais com Telegram/GitHub/Claude e a instalação numa VPS ainda não foram exercitadas de ponta a ponta. Espere arestas e reporte. As respostas do bot são em português; o código, o script de instalação e as docs técnicas são em inglês.

---

## Como funciona

Três serviços Docker com poderes separados. Nenhum publica porta no host.

| Serviço | Papel | Tem acesso a |
|---|---|---|
| `bot` | Confiável: Telegram, GitHub, SQLite, auditoria | Token do Telegram, token do GitHub. **Sem** chave da Anthropic |
| `worker` | Executa o `claude -p` | Chave da Anthropic, repositório (somente leitura), clones de correção. **Sem** tokens do Telegram/GitHub |
| `logs-mcp` | Única porta dos logs para o agente; mascara segredos e dados pessoais | Logs (somente leitura), sem internet |

Garantias de segurança:
- Só a conta de Telegram do dono pareado é obedecida; todo o resto é ignorado em silêncio.
- A triagem não edita nada. As correções acontecem num clone separado, numa branch `oncall/<slug>`.
- Cada botão fica preso ao id da proposta e ao hash do diff. Botão velho ou já usado não faz nada.
- Propostas que mexem em arquivos sensíveis (`.env`, chaves, `.github/workflows`, lockfiles, ...) são recusadas.
- Os logs são mascarados antes de chegar ao modelo (tokens, JWTs, e-mails, CPF/CNPJ, `usuario:senha@`, `Authorization`).
- Limite de custo por pedido e por dia.

---

## Requisitos

- Servidor Linux (ou sua máquina) com **Docker** e o **plugin Compose**. Seu usuário precisa acessar o socket do Docker: `sudo usermod -aG docker $USER`, depois saia e entre de novo.
- `curl` e `bash` (usados pelo `install.sh`).
- Um **token de bot do Telegram** do [@BotFather](https://t.me/BotFather) (`/newbot`).
- Uma **chave de API da Anthropic** com crédito. Use chave de API, não login de assinatura.
- Um **clone local do projeto que você quer depurar** (o bot o monta somente leitura).
- Uma **pasta com os logs da sua aplicação** (um arquivo de log simples funciona; veja [Fontes de log](#fontes-de-log)).
- *Opcional, necessário para PRs e deploy:*
  - Um repositório no GitHub e um **token fine-grained só para esse repositório** com *Contents: write* e *Pull requests: write* (adicione *Actions: write* para deploy/rollback).
  - Uma branch base protegida.
  - Um workflow com gatilho `workflow_dispatch` se você quiser que Publicar faça o deploy (ex.: `deploy.yml`).

Para desenvolvimento e testes (não é preciso só para rodar) você também precisa de **Node 26** e pnpm 9.

---

## Instalação

```bash
git clone <este repo> && cd oncall-agent
./install.sh
```

O script pergunta:

1. Token do bot do Telegram (entrada oculta)
2. Chave de API da Anthropic (entrada oculta)
3. Caminho do clone do seu projeto nesta máquina (`REPO_HOST_PATH`)
4. Caminho da pasta de logs (`LOGS_HOST_DIR`)
5. Repositório do GitHub `dono/nome` (Enter para pular) e, se informado, o token do GitHub

Em seguida ele:
- valida cada credencial na hora (`getMe` do Telegram, uma chamada mínima à Anthropic, acesso ao repositório no GitHub). Se alguma falhar, aborta **sem gravar nada** e diz qual foi;
- grava o `.env` com permissão `0600`;
- constrói e sobe a stack (`docker compose up -d --build --wait`). A primeira build leva alguns minutos;
- mostra um comando de pareamento de uso único, como `/start 123456`.

Rodar `./install.sh` de novo é seguro: ele reaproveita o `.env`, revalida e não troca o dono já pareado.

**Instalação sem perguntas:** exporte as variáveis antes (`TELEGRAM_BOT_TOKEN`, `ANTHROPIC_API_KEY`, `REPO_HOST_PATH`, `LOGS_HOST_DIR` e, opcionalmente, `LOG_FILE`, `GITHUB_TOKEN`, `GITHUB_REPO`, `GITHUB_BASE_BRANCH`, `DEPLOY_WORKFLOW`) e rode o script.

### Pareie sua conta

No Telegram, abra uma **conversa privada** com o seu bot e envie o comando que o instalador mostrou:

```
/start <código>
```

O bot responde "Pareado!". O código vale uma vez, e essa conta passa a ser a única dona. Mensagens de qualquer outra pessoa ficam sem resposta.

---

## Como usar

### Triagem

É só escrever para o bot:

> O checkout está dando erro 500 desde hoje cedo. O que aconteceu?

O agente lê o código e os logs mascarados e responde o que quebrou, desde quando (se os logs disserem), os arquivos envolvidos e uma sugestão. Se não achar a causa, deve dizer isso. Mensagens seguintes continuam a mesma sessão.

### Correção, revisão, PR

```
/corrigir corrigir o erro de nulo quando o carrinho está vazio
```

O agente edita um clone isolado e o bot envia um resumo, os avisos e o diff, com botões:

- **Aprovar**: faz o push de `oncall/<slug>` e abre um PR no GitHub. Tocar duas vezes abre só um PR.
- **Recusar**: descarta o clone e a branch.
- **Ajustar**: encerra esta proposta; envie um novo `/corrigir` com o que você quer mudar.

Sem `GITHUB_TOKEN`/`GITHUB_REPO` o bot não consegue publicar PRs.

### Publicar e rollback

Depois que o PR abre, aparece o botão **Publicar**:
- faz o merge do PR, travado no commit revisado (recusa se houver checks falhando, branch protegida ou conflito, e explica o motivo);
- se `DEPLOY_WORKFLOW` estiver definido, dispara esse workflow e informa sucesso/falha com o link do run;
- se não, só faz o merge e avisa que o deploy é manual.

`/rollback` lista os deploys recentes que deram certo; escolha um e confirme (dois toques) para re-executá-lo. O GitHub só permite re-executar runs de até 30 dias.

### Comandos

| Comando | O que faz |
|---|---|
| *(qualquer texto)* | Triagem somente leitura |
| `/corrigir <descrição>` | Propõe uma correção para aprovação |
| `/novo` | Começa uma conversa nova neste chat/tópico |
| `/cancelar` | Interrompe o que o bot está fazendo |
| `/status` | Sessão atual, gasto de hoje, último deploy |
| `/historico` | Ações recentes (aprovações, pushes, PRs, merges, rollbacks) |
| `/rollback` | Volta para um deploy anterior |

Tópicos de fórum do Telegram funcionam: cada tópico é uma sessão própria.

---

## Configuração

O `./install.sh` grava o `.env`. Você também pode copiar `.env.example` para `.env`, editar e rodar `docker compose up -d --build`. Nunca versione o `.env`.

| Variável | Significado | Padrão |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Token do bot | obrigatório |
| `ANTHROPIC_API_KEY` | Chave de API da Anthropic | obrigatório |
| `REPO_HOST_PATH` | Clone do seu projeto, montado somente leitura | obrigatório |
| `LOGS_HOST_DIR` | Pasta de logs, montada somente leitura | obrigatório |
| `LOG_FILE` | Nome do arquivo de log dentro dessa pasta | `app.log` |
| `GITHUB_TOKEN`, `GITHUB_REPO` | Habilitam PRs (`dono/nome`) | desligado |
| `GITHUB_BASE_BRANCH` | Branch de destino dos PRs | `main` |
| `DEPLOY_WORKFLOW` | Nome do arquivo do workflow, ex.: `deploy.yml` | nenhum (só merge) |
| `MAX_BUDGET_PER_REQUEST_USD` | Teto de gasto por pedido | `0.5` |
| `MAX_BUDGET_PER_DAY_USD` | Teto de gasto por dia; pedidos além dele são recusados | `5` |
| `REQUEST_TIMEOUT_MS` | Tempo limite por pedido | `300000` |
| `CLAUDE_MODEL` | Sobrescreve o modelo | padrão do Claude Code |
| `TEST_COMMAND` | Comando que o agente pode rodar no modo correção | vazio (sem shell) |

> **`TEST_COMMAND` é arriscado.** Ele executa código do repositório (que o agente pode ter alterado) no worker, onde existem a chave da Anthropic e acesso à internet. Deixe vazio, a menos que aceite o risco. Além disso, o resultado dele ainda não aparece nas propostas.

### Fontes de log

Por padrão é lido um arquivo de log: `${LOGS_HOST_DIR}/${LOG_FILE}`. Outras fontes (unidade `journalctl`, container Docker) são suportadas pelo JSON `LOG_SOURCES` no `docker-compose.yaml`. Prefira arquivo ou `journalctl`: a fonte Docker exige o socket do Docker, que equivale a root.

---

## Rodar localmente (sem Docker)

Para experimentar na sua própria máquina. **Sem isolamento**: o worker roda com o seu usuário, então use um repositório descartável e um token do GitHub restrito.

Requisitos: Node 26 (`nvm use 26`), pnpm, o CLI `claude` no seu `PATH` e as mesmas credenciais de cima.

```bash
pnpm install
cp .env.example .env     # preencha TELEGRAM_BOT_TOKEN, ANTHROPIC_API_KEY, REPO_HOST_PATH, LOGS_HOST_DIR
./scripts/run-local.sh
```

O script compila, sobe o logs-mcp, o worker e o bot (cada um só com as variáveis de que precisa), mostra o comando de pareamento (`/start <código>`) e encerra tudo no Ctrl+C. O estado vai para `./data`.

## Operação

```bash
docker compose ps                 # saúde dos três serviços
docker compose logs -f bot        # ou worker / logs-mcp
docker compose restart bot
docker compose down               # para tudo (o volume data guarda dono, sessões e propostas)
```

O estado (dono, sessões, propostas pendentes, auditoria) fica no volume `data`, em SQLite, e sobrevive a reinícios.

---

## Teste na prática (checklist sugerido)

1. **Instale** com `./install.sh` e cronometre (meta: 10 minutos ou menos). Confira que `ls -l .env` mostra `-rw-------`.
2. **Pareamento:** `/start <código>` funciona; uma segunda conta de Telegram não recebe resposta; reusar o código não faz nada.
3. **Máscara:** ponha no log uma linha com CPF, e-mail e token falsos, pergunte ao bot sobre esse erro e confirme que nenhum deles aparece na resposta.
4. **Triagem:** pergunte sobre 3 a 5 bugs reais. Teste `/novo`, `/cancelar` (durante uma resposta longa) e `/status`.
5. **Orçamento:** defina `MAX_BUDGET_PER_DAY_USD=0.01`, reinicie e pergunte duas vezes; o bot deve recusar com um aviso.
6. **Fluxo de correção** (use um repo descartável primeiro): `/corrigir ...`, revise o diff, **Aprovar**, confira que o PR no GitHub bate.
7. **Publicar e `/rollback`** contra um workflow de teste; confira o `/historico`.
8. **Arquivos sensíveis:** peça uma mudança em `.env` ou `.github/workflows/*`; a proposta deve ser recusada.

Versão completa com mais verificações: [`docs/manual-checklist.md`](docs/manual-checklist.md) (em inglês).

### Solução de problemas

- **`permission denied ... docker.sock`:** coloque seu usuário no grupo `docker` e entre de novo na sessão.
- **Worker não saudável no primeiro start:** o worker roda com sistema de arquivos somente leitura. Veja `docker compose logs worker`; se o `claude` precisar de outro ponto gravável, adicione como volume/tmpfs no `docker-compose.yaml`.
- **O instalador diz que uma credencial foi recusada:** ele mostrou qual (com o código HTTP) e não gravou nada. Corrija e rode de novo.
- **O bot não responde:** você precisa ser o dono pareado, numa conversa privada. Veja `docker compose logs bot`.
- **Publicar recusa o merge:** há checks falhando, a branch é protegida ou há conflito. O bot explica e nunca força.

---

## Desenvolvimento

Requer Node 26 e pnpm 9 (`nvm use 26`; veja `.nvmrc`).

```bash
pnpm install
pnpm build                    # tsup -> dist/main/{bot,worker,logs-mcp,pair}.js
pnpm typecheck                # tsc --noEmit
pnpm lint                     # eslint --fix
pnpm test                     # testes unitários (repositórios em memória, sem Docker/rede)
pnpm test:integration         # servidores HTTP reais, git, install.sh com fakes; os testes de container são pulados sem acesso ao Docker
pnpm dev:bot                  # roda o bot a partir do código-fonte (precisa das variáveis do .env.example)
```

### Estrutura do projeto

Em camadas, com dependência `infra -> domain -> core`. Regras para quem contribui e para agentes: [`AGENTS.md`](AGENTS.md) e [`docs/agents/rules/`](docs/agents/rules/README.md).

```
src/
├── core/                 Entity, AppError, códigos de erro, logger, BaseController, Clock
├── domain/<módulo>/      owner, agent, proposal, deploy, audit, logs
│   ├── enterprise/entities/
│   └── application/{use-cases,repositories,gateways,services}   as portas são classes abstratas
└── infra/                adaptadores: env (Zod), container (tsyringe), database/sqlite,
                          telegram (bot, controllers, presenters), worker (runner do claude -p + API HTTP),
                          git, github, logs (leitores + servidor MCP), main (entradas dos processos)
test/{unit,repositories,helpers,integration,isolation}
docker/  docker-compose.yaml  install.sh
```

As specs ficam fora deste repositório, em `../.specs/` (`features/m1-prototipo`, `features/restructure/design.md`).
