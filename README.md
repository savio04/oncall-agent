# oncall-agent

> 🇧🇷 Português · 🇬🇧 [Read in English](README-en.md)

Um bot de Telegram que coloca um agente de IA (OpenAI ou Anthropic, chamados direto pela API) no seu servidor para você investigar bugs de produção e publicar correções simples pelo celular.

1. **Triagem (somente leitura):** pergunte em linguagem natural ("o que aconteceu com o checkout hoje?") e receba a causa provável e os arquivos envolvidos. O agente só consegue ler código e logs mascarados.
2. **Correção com aprovação:** `/corrigir <descrição>` faz o agente trabalhar num clone isolado e te mostra um resumo e o diff com os botões **Aprovar / Recusar / Ajustar**. Aprovar faz o push de uma branch e abre um PR no GitHub.
3. **Publicar e voltar atrás:** um botão **Publicar** separado faz o merge do PR (sem nunca burlar a proteção de branch) e acompanha o workflow de CI/CD. `/rollback` re-executa um deploy anterior que deu certo.

## Exemplo

<p align="center"><img src="docs/images/triage-example.png" alt="Pareamento, menu de comandos e triagem de logs no Telegram" width="560"></p>

<p align="center"><em>Ilustração de uma conversa no Telegram: pareamento, menu de comandos e uma triagem de logs com o texto exato de uma resposta real (os <code>**</code> e as crases aparecem porque o bot envia o texto sem formatação).</em></p>

> **Status: protótipo do M1.** Todo o código está escrito e os testes automatizados passam, mas a imagem Docker, as integrações reais com Telegram/GitHub/OpenAI/Anthropic e a instalação numa VPS ainda não foram exercitadas de ponta a ponta. Espere arestas e reporte. As respostas do bot são em português; o código, o script de instalação e as docs técnicas são em inglês.

---

## Como funciona

Três serviços Docker com poderes separados. Nenhum publica porta no host.

| Serviço | Papel | Tem acesso a |
|---|---|---|
| `bot` | Confiável: Telegram, GitHub, SQLite, auditoria | Token do Telegram, token do GitHub. **Sem** chave do LLM |
| `worker` | Loop do agente: chama a API do provedor (OpenAI ou Anthropic) e executa as ferramentas, cada modo com a sua lista permitida | Chave do LLM, repositório (somente leitura), clones de correção. **Sem** tokens do Telegram/GitHub |
| `logs-mcp` | Única porta dos logs para o agente; mascara segredos e dados pessoais | Logs (somente leitura), sem internet |

Garantias de segurança:
- Só a conta de Telegram do dono pareado é obedecida; todo o resto é ignorado em silêncio.
- A triagem não edita nada. As correções acontecem num clone separado, numa branch `oncall/<slug>`.
- Cada botão fica preso ao id da proposta e ao hash do diff. Botão velho ou já usado não faz nada.
- Propostas que mexem em arquivos sensíveis (`.env`, chaves, `.github/workflows`, lockfiles, ...) são recusadas.
- Os logs são mascarados antes de chegar ao modelo (tokens, JWTs, e-mails, CPF/CNPJ, `usuario:senha@`, `Authorization`).
- Limite de custo por pedido e por dia (calculado a partir dos preços que você informa; veja [Custo](#custo)).

---

## Requisitos

- Servidor Linux (ou sua máquina) com **Docker** e o **plugin Compose**. Seu usuário precisa acessar o socket do Docker: `sudo usermod -aG docker $USER`, depois saia e entre de novo.
- `curl` e `bash` (usados pelo `install.sh`).
- Um **token de bot do Telegram** do [@BotFather](https://t.me/BotFather) (`/newbot`).
- Uma **chave de API da OpenAI ou da Anthropic** com crédito (você escolhe o provedor na instalação). Não é preciso ter o CLI `claude` instalado.
- Um **clone local do projeto que você quer depurar** (o bot o monta somente leitura).
- Uma **pasta com os logs da sua aplicação** (por padrão o `~/.pm2/logs` do pm2; todo arquivo `*.log` nela é lido; veja [Fontes de log](#fontes-de-log)).
- *Opcional, necessário para PRs e deploy:*
  - Um repositório no GitHub e um **token fine-grained só para esse repositório** com *Contents: write* e *Pull requests: write* (adicione *Actions: write* para deploy/rollback).
  - Uma branch base protegida.
  - Um workflow com gatilho `workflow_dispatch` se você quiser que Publicar faça o deploy (ex.: `deploy.yml`).

Para desenvolvimento e testes (não é preciso só para rodar) você também precisa de **Node 26** e pnpm 9.

---

## Instalação

<p align="center"><img src="docs/images/installer-example.png" alt="Instalador guiado no terminal" width="640"></p>

<p align="center"><em>O instalador guiado, com menus por setas e validação na hora. A captura usa um <code>curl</code> e um <code>docker</code> simulados, então as chaves, o código de pareamento e as pastas são de exemplo.</em></p>

```bash
git clone https://github.com/savio04/oncall-agent.git && cd oncall-agent
./install.sh              # com Docker (padrão, isolado)
./install.sh --no-docker  # sem Docker: veja "Sem Docker" mais abaixo
```

Rode como o **seu usuário** (que precisa estar no grupo `docker`), **não com `sudo`**. Se rodar com `sudo`, o instalador corrige sozinho o dono do `.env` (`chown $SUDO_USER`), mas o certo é entrar no grupo `docker`.

O instalador abre com um banner e mostra os passos (`[1/6] Telegram bot`, ...). Onde a resposta vem de uma lista, ele mostra um **menu**: use as setas (`↑`/`↓`, ou `j`/`k`), `Enter` para escolher, ou as teclas `1`-`9` como atalho. Em terminal sem suporte (ou sem TTY) o menu vira uma pergunta numerada. Ele pergunta:

0. Como rodar: **Docker (recomendado, isolado)** ou **processos locais (sem isolamento)**. Se o Docker não estiver instalado, ele oferece continuar em modo local. Sem terminal o padrão é Docker
1. Token do bot do Telegram (entrada oculta)
2. Provedor de LLM (menu: OpenAI / Anthropic) e a chave de API dele (entrada oculta)
3. Modelo (menu: a **sugestão** do provedor, `gpt-5.4-mini` ou `claude-sonnet-5-5`, ou "Other (type it)"; confira na documentação do provedor). O instalador não pergunta preços
4. Caminho do clone do seu projeto (`REPO_HOST_PATH`) e a pasta de logs (`LOGS_HOST_DIR`; menu com `~/.pm2/logs` se existir, pastas `logs` dentro do repositório, ou "Other (type a path)"). O instalador nunca cria a pasta e mostra quantos arquivos `*.log` achou (um aviso se não houver nenhum)
5. GitHub (menu: "Enable pull requests and deploy" / "Skip for now"); se ativar: repositório `dono/nome`, token e, opcionalmente, o workflow de deploy

**Cada credencial é validada na hora**, logo depois de digitada (Telegram `getMe`, a chave do LLM com `GET /v1/models`, acesso ao repositório do GitHub). No modo interativo um valor recusado é perguntado de novo no mesmo lugar (até 3 tentativas, com o motivo); sem terminal o script aborta dizendo qual falhou e o código HTTP.

**Retomar depois de uma falha:** cada resposta validada (e as não secretas, como pasta, modelo e preços) é salva na hora em `.env.draft` (permissão `0600`, escrita atômica, ignorado pelo git). Ao rodar `./install.sh` de novo ele mostra "Resuming: found saved answers (...)" (sem imprimir segredos, no máximo os 4 últimos caracteres), não pergunta o que já está salvo e re-valida em silêncio; um valor que passou a falhar é perguntado de novo. Prioridade: variáveis exportadas > `.env` > `.env.draft`. O `.env` só aparece **completo** e, ao ser gravado, o rascunho é apagado. Se der **Ctrl+C**, o rascunho não se perde: o instalador avisa "Progress saved in .env.draft; run ./install.sh again to continue".

Em seguida ele:
- grava o `.env` com permissão `0600`;
- (Docker) constrói e sobe a stack (`docker compose up -d --build --wait`). A primeira build leva alguns minutos. Se o Docker recusar por permissão no socket (`permission denied ... docker.sock`), o `.env` fica guardado, ele diz para rodar `sudo usermod -aG docker $USER` e entrar de novo, e a próxima execução reaproveita o `.env` sem perguntar nada;
- (Docker) mostra num quadro-resumo o comando de pareamento de uso único, como `/start 123456`.

Rodar `./install.sh` de novo é seguro: ele reaproveita o `.env` (sem perguntas), revalida e não troca o dono já pareado. O banner e as cores só aparecem em terminal (`NO_COLOR` desliga as cores).

**Instalação sem perguntas:** exporte as variáveis antes (`TELEGRAM_BOT_TOKEN`, `LLM_PROVIDER` (`openai` ou `anthropic`), `LLM_API_KEY`, `LLM_MODEL`, `REPO_HOST_PATH`, `LOGS_HOST_DIR` (opcional se existir `~/.pm2/logs`) e, opcionalmente, `GITHUB_TOKEN`, `GITHUB_REPO`, `GITHUB_BASE_BRANCH`, `DEPLOY_WORKFLOW`, `LLM_BASE_URL`, `LLM_INPUT_PRICE_PER_MTOK_USD`, `LLM_OUTPUT_PRICE_PER_MTOK_USD`) e rode o script. Use `INSTALL_MODE=local` (ou `--no-docker`) para o modo sem Docker.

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
| `LLM_PROVIDER` | `openai` ou `anthropic` | obrigatório (worker) |
| `LLM_API_KEY` | Chave de API do provedor escolhido (só o worker a recebe) | obrigatório (worker) |
| `LLM_MODEL` | Id do modelo (ex.: `gpt-5.4-mini`, `claude-sonnet-5-5`; sugestões, confira na doc do provedor) | obrigatório (worker) |
| `LLM_INPUT_PRICE_PER_MTOK_USD`, `LLM_OUTPUT_PRICE_PER_MTOK_USD` | Preço em USD por milhão de tokens de entrada e de saída; sem eles o custo não é medido e os tetos em USD ficam desligados | vazio (tetos em USD desligados) |
| `LLM_BASE_URL` | Sobrescreve a URL da API (proxy, testes) | URL oficial do provedor |
| `REPO_HOST_PATH` | Clone do seu projeto, montado somente leitura | obrigatório |
| `LOGS_HOST_DIR` | Pasta de logs, montada somente leitura; cada arquivo `*.log` dela é uma fonte | `~/.pm2/logs` no `install.sh`/`run-local.sh` se existir; senão obrigatório |
| `GITHUB_TOKEN`, `GITHUB_REPO` | Habilitam PRs (`dono/nome`) | desligado |
| `GITHUB_BASE_BRANCH` | Branch de destino dos PRs | `main` |
| `DEPLOY_WORKFLOW` | Nome do arquivo do workflow, ex.: `deploy.yml` | nenhum (só merge) |
| `MAX_BUDGET_PER_REQUEST_USD` | Teto de gasto por pedido | `0.5` |
| `MAX_BUDGET_PER_DAY_USD` | Teto de gasto por dia; pedidos além dele são recusados | `5` |
| `REQUEST_TIMEOUT_MS` | Tempo limite por pedido | `300000` |
| `TEST_COMMAND` | Comando que o agente pode rodar no modo correção | vazio (sem shell) |

> **`TEST_COMMAND` é arriscado.** Ele executa código do repositório (que o agente pode ter alterado) no worker, onde existem a chave do LLM e acesso à internet. Deixe vazio, a menos que aceite o risco. Além disso, o resultado dele ainda não aparece nas propostas.

### Custo

Não há tabela de preços embutida (os preços mudam) e o `install.sh` não os pergunta. Se você definir `LLM_INPUT_PRICE_PER_MTOK_USD` e `LLM_OUTPUT_PRICE_PER_MTOK_USD` no `.env`, o custo de cada pedido é calculado a partir do **uso de tokens informado pela API** multiplicado por eles, e os tetos por pedido e por dia passam a valer (se os preços estiverem errados, os tetos também estarão; reveja-os quando trocar de modelo). **Sem os preços, o custo vale 0 e os tetos em USD nunca disparam**; o worker avisa isso no log ao iniciar. Os limites de turnos e de tempo continuam valendo.

### Fontes de log

Cada arquivo `*.log` regular em `LOGS_HOST_DIR` (sem recursão, links simbólicos ignorados) é uma **fonte de log**, com o nome do arquivo sem `.log` (`api-out.log` -> `api-out`). A pasta é relida a cada pergunta, então apps e arquivos novos aparecem sem reiniciar. O agente usa `list_log_sources` para vê-las; `search_logs` e `error_summary` sem `source` rodam em todas, agrupadas por fonte (só as 20 modificadas mais recentemente são lidas; o resto é informado como omitido). Um arquivo ilegível é reportado como tal sem derrubar a consulta inteira. Tudo é mascarado antes de qualquer busca.

Outras fontes (unidade `journalctl`, container Docker, um arquivo isolado em outro lugar) podem ser adicionadas pelo JSON `LOG_SOURCES`; em caso de nome repetido, `LOG_SOURCES` vence. Prefira arquivo ou `journalctl`: a fonte Docker exige o socket do Docker, que equivale a root. Defina `LOGS_DIR` só ao rodar o logs-mcp fora do compose (o compose usa `/logs`).

#### pm2

- **Seu app não precisa rodar com pm2.** O bot só lê arquivos `*.log` de uma pasta: qualquer app que grave logs em arquivo serve (systemd redirecionando a saída, `node app.js >> /pasta/app.log 2>&1`, uma biblioteca de log...). O pm2 só é o padrão porque já grava `<app>-out.log` e `<app>-error.log` em `~/.pm2/logs`. Se o app escreve só no console, redirecione para um arquivo.
- Pasta padrão: `~/.pm2/logs`. Defina `LOGS_HOST_DIR` para usar outra (no `.env`, ou exportada antes do `./install.sh`).
- O pm2 grava `<app>-out.log` e `<app>-error.log` por app: cada um vira uma fonte (`<app>-out`, `<app>-error`).
- Com o pm2-logrotate, arquivos rotacionados como `<app>-out__2026-12-10_00-00-00.log` também aparecem como fontes extras, ordenadas por recência; nas consultas em todas as fontes só as 20 mais recentes são lidas, então informe a `source` para investigar uma antiga.
- **Permissões:** o container roda como uid 1000, então os arquivos precisam ser legíveis por todos ou pertencer ao uid 1000 (`chmod o+r ~/.pm2/logs/*.log`, ou rode o pm2 com esse usuário).
- **A pasta precisa estar na máquina onde o bot roda.** Se o pm2 roda em OUTRO servidor, sincronize ou monte os logs dele aqui (rsync, sshfs, ...).

---

## Sem Docker

Para experimentar na sua máquina ou rodar num servidor sem Docker. **Sem isolamento** (veja a tabela abaixo): use um repositório descartável e um token do GitHub restrito.

Requisitos: Node 26 (`nvm use 26`), pnpm, curl e as mesmas credenciais de cima (chave de API de um provedor de LLM; não precisa do CLI `claude`).

**1. Instalador.** `./install.sh --no-docker` (ou `INSTALL_MODE=local`) faz as mesmas perguntas, validações, retomada por `.env.draft` e grava o mesmo `.env` (`0600`), mas **não** usa o Docker nem o compose. Ele confere Node >= 26 (`nvm use 26`), pnpm e curl, mostra um aviso honesto sobre a falta de isolamento e, em terminal, oferece "Start it now?" (roda `./scripts/run-local.sh`). Dispensa o `cp .env.example .env` manual.

```bash
./install.sh --no-docker
./scripts/run-local.sh      # instala dependências se faltar, compila, mostra /start <código> e sobe tudo
./scripts/run-local.sh --separate   # três processos em vez de um (veja "Memória")
```

O `run-local.sh` compila, mostra o comando de pareamento (`/start <código>`) e sobe o oncall-agent em **um único processo** (~95 MB), com o worker e o leitor de logs escutando só em `127.0.0.1`. Com `--separate`, sobe os três processos (logs-mcp, worker e bot), cada um só com as variáveis de que precisa (~250 MB). Ctrl+C encerra tudo. O estado vai para `./data` (o histórico das sessões do worker, em `./data/worker`, configurável com `WORKER_DATA_DIR`). Como o código de pareamento só existe com os processos no ar, ele é mostrado pelo `run-local.sh`, não pelo instalador.

**2. Mantendo no ar.** Os processos do `run-local.sh` morrem quando o terminal fecha. Para deixá-los rodando, use um destes exemplos (depois de `pnpm install && pnpm build`). Por padrão, um único processo; para a separação de variáveis por serviço do `docker-compose.yaml`, use a variante de três processos:
- **pm2:** [`docs/deploy/ecosystem.config.js`](docs/deploy/ecosystem.config.js) lê o `.env` e sobe um app (`pm2 start docs/deploy/ecosystem.config.js && pm2 save && pm2 startup`); com `ONCALL_SEPARATE=1` sobe três apps, cada um só com o que usa. Atenção: o pm2 repassa o ambiente do shell que o iniciou; suba-o de um shell sem segredos exportados.
- **systemd, um processo:** [`oncall-agent.service`](docs/deploy/oncall-agent.service) (`/etc/oncall-agent/env`, `chmod 600`).
- **systemd, três processos:** [`oncall-agent-logs-mcp.service`](docs/deploy/oncall-agent-logs-mcp.service), [`oncall-agent-worker.service`](docs/deploy/oncall-agent-worker.service) e [`oncall-agent-bot.service`](docs/deploy/oncall-agent-bot.service): ajuste os caminhos/usuário, coloque os segredos de cada serviço em `/etc/oncall-agent/{worker,bot}.env` (`chmod 600`) e rode `systemctl enable --now`. O ambiente de cada unidade é limpo, então só vale o que está nela.
- O código de pareamento (uma vez, antes do primeiro `/start`): `DATA_DIR=$PWD/data node dist/main/pair.js`.

**3. O que se perde sem Docker:**

| Proteção | Com Docker | Sem Docker |
|---|---|---|
| Isolamento worker/bot | Containers e redes separados | Mesmo usuário e mesmo SO: um processo comprometido enxerga os arquivos e o ambiente dos outros |
| Repositório somente leitura | Montado `:ro` | Acesso de escrita do seu usuário; a regra "só escreve no clone" é só do código do agente |
| Separação de rede | O `logs-mcp` não tem internet; nada publica porta no host | Sem isolamento de rede: o worker e o leitor de logs ouvem só em `127.0.0.1` (`8080` e `8081`), mas o processo sai para a internet |
| Usuário sem privilégios / `cap_drop` | Usuário não-root, capacidades removidas, raiz somente leitura | Roda com o seu usuário e todas as suas permissões |
| Segredos por processo | Cada serviço recebe só as suas variáveis | No processo único, a chave do LLM e o token do GitHub ficam juntos; com `--separate`/systemd de três unidades, cada um recebe só os seus (no pm2 depende do shell que o iniciou) |

### Memória

Medido em repouso, Node 26: **Docker** ~80-90 MB por serviço (~260 MB nos três, com limite de memória no compose); **sem Docker, processo único** ~95 MB; sem Docker com `--separate` ~250 MB. Cada processo Node paga ~40 MB só de base, por isso o processo único é o modo enxuto. O Docker e o `run-local.sh` usam `--max-semi-space-size=1`, que poupa ~10 MB por processo. Os logs lidos são limitados a 1 MB por arquivo (a ponta final), então pastas grandes não aumentam a memória. Picos durante uma triagem ou `/corrigir` não foram medidos.

## Operação

```bash
docker compose ps                 # saúde dos três serviços
docker compose logs -f bot        # ou worker / logs-mcp
docker compose restart bot
docker compose down               # para tudo (o volume data guarda dono, sessões e propostas)
```

O estado (dono, sessões, propostas pendentes, auditoria) fica no volume `data`, em SQLite, e sobrevive a reinícios. O histórico das conversas do agente (para continuar a triagem) fica no volume `worker-data`, montado em `/data` no worker.

---

## Teste na prática (checklist sugerido)

1. **Instale** com `./install.sh` e cronometre (meta: 10 minutos ou menos). Confira que `ls -l .env` mostra `-rw-------`.
2. **Pareamento:** `/start <código>` funciona; uma segunda conta de Telegram não recebe resposta; reusar o código não faz nada.
3. **Fontes de log:** peça ao bot para listar as fontes de log; suba um app novo no pm2 (ou crie um `*.log` novo na pasta) e pergunte de novo sem reiniciar: ele deve aparecer.
4. **Máscara:** ponha no log uma linha com CPF, e-mail e token falsos, pergunte ao bot sobre esse erro e confirme que nenhum deles aparece na resposta.
5. **Triagem:** pergunte sobre 3 a 5 bugs reais. Teste `/novo`, `/cancelar` (durante uma resposta longa) e `/status`.
6. **Orçamento:** defina `MAX_BUDGET_PER_DAY_USD=0.01`, reinicie e pergunte duas vezes; o bot deve recusar com um aviso.
7. **Fluxo de correção** (use um repo descartável primeiro): `/corrigir ...`, revise o diff, **Aprovar**, confira que o PR no GitHub bate.
8. **Publicar e `/rollback`** contra um workflow de teste; confira o `/historico`.
9. **Arquivos sensíveis:** peça uma mudança em `.env` ou `.github/workflows/*`; a proposta deve ser recusada.

Versão completa com mais verificações: [`docs/manual-checklist.md`](docs/manual-checklist.md) (em inglês).

### Solução de problemas

- **`409: Conflict: terminated by other getUpdates request`:** outra instância está usando o **mesmo token** do bot (por exemplo, o Docker do `./install.sh` ainda rodando e você iniciou o `run-local.sh`, ou o contrário). Só um processo pode fazer polling por token. Pare o outro (`docker compose down`, ou o Ctrl+C do `run-local.sh`) antes de iniciar este. Se usa dois ambientes, crie um bot por ambiente no @BotFather.
- **`permission denied ... docker.sock`:** coloque seu usuário no grupo `docker` e entre de novo na sessão.
- **Worker não saudável no primeiro start:** o worker roda com sistema de arquivos somente leitura. Veja `docker compose logs worker`; o worker só grava em `/data` (volume `worker-data`), `/workspaces` e `/tmp`.
- **O worker não inicia e reclama de variável ausente:** `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` são obrigatórios (os preços são opcionais).
- **Erro 401/403 do provedor, ou "model not found":** provedor, chave e modelo precisam combinar (chave da OpenAI com `LLM_PROVIDER=anthropic` é recusada, e um id de modelo de um provedor não existe no outro). Corrija o `.env` e rode `docker compose up -d` (ou `./install.sh` de novo, que revalida a chave).
- **Erro 429 do provedor:** limite de taxa ou falta de crédito na conta; o worker tenta de novo algumas vezes e depois informa o erro.
- **O instalador diz que uma credencial foi recusada:** ele mostrou qual (com o código HTTP) e não gravou nada. Corrija e rode de novo.
- **`Could not read source '<nome>'`:** esse arquivo não é legível pelo container (uid 1000): ajuste as permissões (veja [pm2](#pm2)).
- **"No log sources found":** a pasta de logs não tem arquivos `*.log` (vazia, `LOGS_HOST_DIR` errado, ou o app ainda não logou).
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
                          telegram (bot, controllers, presenters), worker (loop do agente, provedores OpenAI/Anthropic, ferramentas, API HTTP),
                          git, github, logs (leitores + servidor MCP), main (entradas dos processos)
test/{unit,repositories,helpers,integration,isolation}
docker/  docker-compose.yaml  install.sh
```

## Roadmap

**Próxima feature: WhatsApp.** Hoje o oncall-agent conversa só pelo Telegram. A ideia é permitir o mesmo fluxo (triagem, `/corrigir` com aprovação, publicar e `/rollback`) também pelo WhatsApp, com o canal escolhido por configuração. Ainda **não está implementado**; o desenho abaixo é a intenção, não um compromisso de prazo.

- **Canal como adaptador.** O domínio (`src/domain/`) já não importa o Telegram, e o canal vive em `src/infra/telegram/`. O WhatsApp entraria como um segundo adaptador em `src/infra/`, reaproveitando os casos de uso, o worker e o logs-mcp sem mudança.
- **O que precisa ser generalizado antes.** Alguns detalhes ainda são do Telegram: o dono é identificado por `telegramId`, o payload dos botões (`callback_data`) é limitado a 64 bytes, as sessões usam tópicos do Telegram e o limite do diff foi pensado para uma mensagem do Telegram. Isso vira um conceito de "canal" (identidade do dono, ações e limites de mensagem).
- **Pontos em aberto.** A API oficial do WhatsApp (Cloud API) exige conta Meta Business e um endereço HTTPS público para receber webhooks, ao contrário do Telegram, que funciona por polling e não precisa de porta aberta. Isso afeta o modo sem Docker e a regra de que nada publica porta no host. Botões e mensagens longas também têm limites próprios. Bibliotecas não oficiais existem, mas violam os termos de uso e podem levar ao bloqueio do número, por isso não são o caminho previsto.
- **Segurança.** O mesmo princípio vale: só o dono pareado é obedecido, e a aprovação continua presa ao `proposalId` e ao hash do diff.

Sugestões e ajuda são bem-vindas: abra uma issue descrevendo como você pretende usar.

## Contribuir, segurança e licença

- Contribuições: [`CONTRIBUTING.md`](CONTRIBUTING.md).
- Encontrou uma vulnerabilidade? **Não abra uma issue pública**: veja [`SECURITY.md`](SECURITY.md).
- Licença: [MIT](LICENSE).

