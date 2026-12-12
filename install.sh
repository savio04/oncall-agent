#!/usr/bin/env bash
# Installs oncall-agent: validates each credential as soon as it is entered, writes .env (0600), starts compose
# and prints the pairing code.
# Idempotent: running it again reuses .env, revalidates the credentials and leaves an already paired owner alone.
# Resumable: every validated answer is saved in .env.draft (0600) and reused by the next run; the draft is deleted
# once .env is written. .env itself only ever appears complete.
# For unattended use, export the variables first (TELEGRAM_BOT_TOKEN, LLM_PROVIDER, LLM_API_KEY, LLM_MODEL,
# LLM_INPUT_PRICE_PER_MTOK_USD, LLM_OUTPUT_PRICE_PER_MTOK_USD, REPO_HOST_PATH, LOGS_HOST_DIR...).
# Run it as your own user (in the docker group), not with sudo.
# Without Docker: ./install.sh --no-docker (or INSTALL_MODE=local) writes the same .env and skips compose;
# then start the processes with ./scripts/run-local.sh (no isolation, see the README).
set -euo pipefail

ENV_FILE=".env"
DRAFT=".env.draft"
TOTAL_STEPS=6
KEYS=(TELEGRAM_BOT_TOKEN LLM_PROVIDER LLM_API_KEY LLM_MODEL LLM_INPUT_PRICE_PER_MTOK_USD LLM_OUTPUT_PRICE_PER_MTOK_USD LLM_BASE_URL
      REPO_HOST_PATH LOGS_HOST_DIR GITHUB_TOKEN GITHUB_REPO GITHUB_BASE_BRANCH DEPLOY_WORKFLOW)
WRITE_KEYS=("${KEYS[@]}" MAX_BUDGET_PER_REQUEST_USD MAX_BUDGET_PER_DAY_USD TEST_COMMAND)

declare -A V=()        # current value of each variable
declare -A SAVED=()    # keys whose value passed validation (these go to the draft)
declare -A DRAFTED=()  # keys whose value still comes from the draft (for the "Resuming" notice)
TMPFILES=()
STTY_SAVED=""
STEP_N=0
HAD_ENV=""
ERR=""
REPO_BAD=""
MENU_INDEX=0
MENU_CHOICE=""
MODE="${INSTALL_MODE:-}"   # docker | local ("" = ask when interactive, docker otherwise)
LOG_COUNT=0
SUMMARY=()
INTERACTIVE=0
[[ -t 0 ]] && INTERACTIVE=1
TTY_OUT=0
[[ -t 1 ]] && TTY_OUT=1

# ---------------------------------------------------------------- look and feel
C_0="" C_B="" C_DIM="" C_R="" C_G="" C_Y="" C_C=""
if [[ $TTY_OUT == 1 && -z "${NO_COLOR:-}" && "${TERM:-dumb}" != dumb ]]; then
  C_0=$'\e[0m' C_B=$'\e[1m' C_DIM=$'\e[2m' C_R=$'\e[31m' C_G=$'\e[32m' C_Y=$'\e[33m' C_C=$'\e[36m'
fi
M_OK="OK" M_ERR="x" M_WARN="!" M_PTR=">" BX_H="-" BX_V="|" BX_TL="+" BX_TR="+" BX_BL="+" BX_BR="+"
case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in
  *[Uu][Tt][Ff]-8* | *[Uu][Tt][Ff]8*)
    M_OK="✓" M_ERR="✗" M_PTR="❯" BX_H="─" BX_V="│" BX_TL="┌" BX_TR="┐" BX_BL="└" BX_BR="┘" ;;
esac

ok() { echo "${C_G}${M_OK}${C_0} $*"; }
warn() { echo "${C_Y}${M_WARN}${C_0} $*"; }
bad() { echo "${C_R}${M_ERR}${C_0} $*" >&2; }
note() { echo "${C_DIM}$*${C_0}"; }
step() { STEP_N=$((STEP_N + 1)); echo; echo "${C_B}[$STEP_N/$TOTAL_STEPS] $1${C_0}"; }

fail() {
  echo "${C_R}${M_ERR}${C_0} Error: $*" >&2
  if [[ -f "$DRAFT" ]]; then echo "  Progress saved in $DRAFT; run ./install.sh again to continue." >&2; fi
  exit 1
}

show_banner() {
  if [[ $INTERACTIVE == 1 && $TTY_OUT == 1 ]]; then
    printf '%s' "$C_C$C_B"
    cat <<'LOGO'

   ###  ####   ####  ###  ##  ##       ###   ####  ###  ####   #
  #   # #   # #         #  #   #          # #   # #   # #   # ###
  #   # #   # #      ####  #   #  ###  ####  #### ##### #   #  #
  #   # #   # #     #   #  #   #      #   #     # #     #   #  #
   ###  #   #  ####  #### ### ###      ####  ###   #### #   #  ##
LOGO
    printf '%s\n' "$C_0"
    echo "  ${C_DIM}your on-call engineer, in Telegram${C_0}"
  fi
}

box() { # box line... ; a line starting with \x01 is highlighted
  local w=0 l bar
  for l in "$@"; do
    l="${l#$'\x01'}"
    if ((${#l} > w)); then w=${#l}; fi
  done
  printf -v bar '%*s' $((w + 2)) ''
  bar="${bar// /$BX_H}"
  echo "$BX_TL$bar$BX_TR"
  for l in "$@"; do
    if [[ "$l" == $'\x01'* ]]; then
      l="${l#$'\x01'}"
      printf '%s %s%s%s%*s %s\n' "$BX_V" "$C_B$C_G" "$l" "$C_0" $((w - ${#l})) '' "$BX_V"
    else
      printf '%s %s%*s %s\n' "$BX_V" "$l" $((w - ${#l})) '' "$BX_V"
    fi
  done
  echo "$BX_BL$bar$BX_BR"
}

# ---------------------------------------------------------------- terminal safety
cleanup() {
  if [[ -n "$STTY_SAVED" ]]; then stty "$STTY_SAVED" 2>/dev/null || true; STTY_SAVED=""; fi
  if [[ -t 2 ]]; then printf '\e[?25h' >&2; fi
  if ((${#TMPFILES[@]})); then rm -f "${TMPFILES[@]}"; fi
}
on_signal() {
  cleanup
  echo >&2
  if [[ -f "$DRAFT" ]]; then
    echo "Progress saved in $DRAFT; run ./install.sh again to continue." >&2
  else
    echo "Interrupted. Nothing was written." >&2
  fi
  exit 130
}

# ---------------------------------------------------------------- files, draft, ownership
own() { # when run through sudo, hand the files to the real user
  if [[ -n "${SUDO_USER:-}" && "$SUDO_USER" != root ]]; then chown "$SUDO_USER" "$@" 2>/dev/null || true; fi
  return 0
}

check_readable() {
  local f="$1" owner
  if [[ -e "$f" && ! -r "$f" ]]; then
    owner=$(stat -c %U "$f" 2>/dev/null || echo "another user")
    fail "$f is owned by $owner; run: sudo chown ${USER:-$(id -un)} $f"
  fi
}

load_file() { # load_file path [draft]  (KEY=value lines only; never executed)
  local k v
  [[ -f "$1" ]] || return 0
  while IFS='=' read -r k v || [[ -n "$k" ]]; do
    [[ "$k" =~ ^[A-Z_][A-Z0-9_]*$ ]] || continue
    v="${v%%[[:space:]]#*}"                 # inline comment: `KEY=value   # note`
    [[ "$v" == \#* ]] && v=""               # `KEY=   # note` means empty
    v="${v#"${v%%[![:space:]]*}"}"          # trim leading spaces
    v="${v%"${v##*[![:space:]]}"}"          # trim trailing spaces
    [[ -n "$v" ]] || continue
    if [[ "${V[$k]:-}" != "$v" ]]; then unset "SAVED[$k]"; fi
    V[$k]="$v"
    if [[ -n "${2:-}" ]]; then DRAFTED[$k]=1; SAVED[$k]=1; else unset "DRAFTED[$k]"; fi
  done < "$1"
  return 0
}

write_draft() { # atomic, 0600 from creation; only validated answers
  local k tmp n=0
  for k in "${KEYS[@]}"; do
    if [[ -n "${SAVED[$k]:-}" && -n "${V[$k]:-}" ]]; then n=$((n + 1)); fi
  done
  if ((n == 0)); then rm -f "$DRAFT"; return 0; fi
  tmp=$(umask 077; mktemp ".env.draft.XXXXXX")
  TMPFILES+=("$tmp")
  for k in "${KEYS[@]}"; do
    if [[ -n "${SAVED[$k]:-}" && -n "${V[$k]:-}" ]]; then printf '%s=%s\n' "$k" "${V[$k]}" >> "$tmp"; fi
  done
  chmod 600 "$tmp"
  own "$tmp"
  mv -f "$tmp" "$DRAFT"
}
mark_saved() { SAVED[$1]=1; write_draft; }
drop() { unset "V[$1]" "SAVED[$1]" "DRAFTED[$1]"; write_draft; }

label() { # human name of a key, secrets show only their last 4 characters
  local v="${V[$1]:-}"
  case "$1" in
    TELEGRAM_BOT_TOKEN) echo "Telegram token (...${v: -4})" ;;
    LLM_API_KEY) echo "LLM key (...${v: -4})" ;;
    GITHUB_TOKEN) echo "GitHub token (...${v: -4})" ;;
    LLM_PROVIDER) echo "LLM provider" ;;
    LLM_MODEL) echo "model" ;;
    LLM_INPUT_PRICE_PER_MTOK_USD | LLM_OUTPUT_PRICE_PER_MTOK_USD) echo "price" ;;
    REPO_HOST_PATH) echo "repository path" ;;
    LOGS_HOST_DIR) echo "logs folder" ;;
    GITHUB_REPO) echo "GitHub repository" ;;
    *) echo "$1" ;;
  esac
}

resume_notice() {
  local k items="" seen=" " l
  for k in "${KEYS[@]}"; do
    [[ -n "${DRAFTED[$k]:-}" ]] || continue
    l=$(label "$k")
    [[ "$seen" == *" $l "* ]] && continue
    seen+="$l "
    items+="${items:+, }$l"
  done
  if [[ -n "$items" ]]; then note "Resuming: found saved answers ($items). They are not asked again."; fi
}

# ---------------------------------------------------------------- menus and prompts
select_menu() { # select_menu "Title" opt1 opt2 ... -> MENU_INDEX (0-based) and MENU_CHOICE
  local title="$1"; shift
  local -a opts=("$@")
  local n=${#opts[@]} cur=0 i r key rest tries=0
  if [[ ! -t 0 || ! -t 2 || "${TERM:-dumb}" == dumb ]]; then
    echo "$title" >&2
    for ((i = 0; i < n; i++)); do printf '  %d) %s\n' $((i + 1)) "${opts[i]}" >&2; done
    while :; do
      read -r -p "Choose 1-$n [1]: " r || fail "no input (stdin closed)."
      r="${r:-1}"
      if [[ "$r" =~ ^[0-9]+$ ]] && ((r >= 1 && r <= n)); then cur=$((r - 1)); break; fi
      tries=$((tries + 1))
      if ((tries >= 3)); then fail "invalid choice."; fi
      echo "Please type a number from 1 to $n." >&2
    done
    MENU_INDEX=$cur; MENU_CHOICE="${opts[cur]}"
    return 0
  fi
  STTY_SAVED=$(stty -g 2>/dev/null || true)
  printf '\e[?25l' >&2
  printf '%s %s(up/down or j/k, Enter, or 1-%d)%s\n' "$title" "$C_DIM" "$n" "$C_0" >&2
  while :; do
    for ((i = 0; i < n; i++)); do
      if ((i == cur)); then
        printf '\r\e[K  %s%s %s%s\n' "$C_C$C_B" "$M_PTR" "${opts[i]}" "$C_0" >&2
      else
        printf '\r\e[K    %s\n' "${opts[i]}" >&2
      fi
    done
    IFS= read -rsn1 key || { cleanup; fail "no input (stdin closed)."; }
    case "$key" in
      $'\e')
        rest=""
        read -rsn2 -t 0.5 rest || true
        case "$rest" in
          '[A' | 'OA') cur=$(((cur + n - 1) % n)) ;;
          '[B' | 'OB') cur=$(((cur + 1) % n)) ;;
        esac ;;
      k) cur=$(((cur + n - 1) % n)) ;;
      j) cur=$(((cur + 1) % n)) ;;
      [1-9]) if ((key <= n)); then cur=$((key - 1)); break; fi ;;
      '') break ;;
    esac
    printf '\e[%dA' "$n" >&2
  done
  printf '\e[%dA\r\e[J' $((n + 1)) >&2
  cleanup
  MENU_INDEX=$cur; MENU_CHOICE="${opts[cur]}"
  ok "$title: ${opts[cur]}"
  return 0
}

prompt() { # prompt "msg" [secret] [default] -> REPLY_VAL
  local msg="$1" secret="${2:-}" default="${3:-}" r=""
  if [[ -n "$secret" ]]; then
    read -r -s -p "$msg: " r || fail "no input (stdin closed)."
    echo >&2
  else
    read -r -p "$msg${default:+ [$default]}: " r || fail "no input (stdin closed)."
  fi
  REPLY_VAL="${r:-$default}"
}

# ---------------------------------------------------------------- validators (set ERR on failure)
call() { curl -sS --max-time 20 --config - -o /dev/null -w '%{http_code}'; }
# Credentials go to curl on stdin (--config -): the secret never shows up in argv (nor in `ps`).

http_err() { # http_err "what" code
  ERR="$1 (HTTP $2)"
  if [[ "$2" == 000 ]]; then ERR+="; no response, check the network"; fi
}

v_nolf() {
  if [[ "${V[$1]:-}" == *$'\n'* ]]; then ERR="$1 contains a line break."; return 1; fi
}
v_secret() { # no line breaks, spaces, quotes or backslashes (they would break the curl config)
  local re='[[:space:]"\\]'
  v_nolf "$1" || return 1
  if [[ "${V[$1]:-}" =~ $re ]]; then ERR="$1 must not contain spaces, quotes or backslashes."; return 1; fi
}
v_telegram() {
  local code
  v_secret TELEGRAM_BOT_TOKEN || return 1
  code=$(printf 'url = "https://api.telegram.org/bot%s/getMe"\n' "${V[TELEGRAM_BOT_TOKEN]}" | call) || code=000
  [[ "$code" == 200 ]] || { http_err "the Telegram token was refused" "$code"; return 1; }
  ok "Telegram token accepted"
}
v_provider() {
  case "${V[LLM_PROVIDER]:-}" in
    1 | openai | OpenAI) V[LLM_PROVIDER]=openai ;;
    2 | anthropic | Anthropic) V[LLM_PROVIDER]=anthropic ;;
    *) ERR="LLM_PROVIDER must be openai or anthropic (got: ${V[LLM_PROVIDER]:-})."; return 1 ;;
  esac
}
v_llm_key() {
  local code
  v_secret LLM_API_KEY || return 1
  if [[ -n "${V[LLM_BASE_URL]:-}" ]]; then
    note "LLM_BASE_URL is set: skipping the live check of the ${V[LLM_PROVIDER]} key."
    return 0
  fi
  if [[ "${V[LLM_PROVIDER]}" == openai ]]; then
    code=$(printf 'url = "https://api.openai.com/v1/models"\nheader = "Authorization: Bearer %s"\n' "${V[LLM_API_KEY]}" | call) || code=000
    [[ "$code" == 200 ]] || { http_err "the OpenAI key was refused" "$code"; return 1; }
    ok "OpenAI key accepted"
  else
    code=$(printf 'url = "https://api.anthropic.com/v1/models"\nheader = "x-api-key: %s"\nheader = "anthropic-version: 2023-06-01"\n' "${V[LLM_API_KEY]}" | call) || code=000
    [[ "$code" == 200 ]] || { http_err "the Anthropic key was refused" "$code"; return 1; }
    ok "Anthropic key accepted"
  fi
}
v_model() { v_nolf LLM_MODEL; }
v_price() { # v_price KEY
  v_nolf "$1" || return 1
  awk -v n="${V[$1]:-}" 'BEGIN { exit !(n ~ /^([0-9]+\.?[0-9]*|\.[0-9]+)$/ && n + 0 > 0) }' \
    || { ERR="$1 must be a positive number (got: ${V[$1]:-})."; return 1; }
}
v_price_in() { v_price LLM_INPUT_PRICE_PER_MTOK_USD; }
v_price_out() { v_price LLM_OUTPUT_PRICE_PER_MTOK_USD; }
v_dir() { # v_dir KEY
  v_nolf "$1" || return 1
  [[ -d "${V[$1]:-}" ]] || { ERR="$1 is not a folder: ${V[$1]:-}"; return 1; }
}
v_repo_dir() { v_dir REPO_HOST_PATH; }
v_logs_dir() { v_dir LOGS_HOST_DIR; }
v_repo_format() {
  v_nolf GITHUB_REPO || return 1
  [[ "${V[GITHUB_REPO]:-}" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] \
    || { ERR="GITHUB_REPO must look like owner/name (got: ${V[GITHUB_REPO]:-})."; return 1; }
}
v_github() {
  local code
  v_secret GITHUB_TOKEN || return 1
  code=$(printf 'url = "https://api.github.com/repos/%s"\nheader = "Authorization: Bearer %s"\n' "${V[GITHUB_REPO]}" "${V[GITHUB_TOKEN]}" | call) || code=000
  if [[ "$code" != 200 ]]; then
    http_err "the GitHub token cannot reach ${V[GITHUB_REPO]}" "$code"
    if [[ "$code" == 404 ]]; then ERR+="; check the repository name and that the token covers it"; REPO_BAD=1; fi
    return 1
  fi
  ok "GitHub access to ${V[GITHUB_REPO]} confirmed"
}

# ---------------------------------------------------------------- getters (interactive only)
model_hint() { if [[ "${V[LLM_PROVIDER]:-}" == anthropic ]]; then echo "claude-sonnet-5-5"; else echo "gpt-4.1"; fi; }

g_telegram() { prompt "Telegram bot token (from @BotFather)" secret; V[TELEGRAM_BOT_TOKEN]="$REPLY_VAL"; }
g_provider() {
  select_menu "LLM provider" "OpenAI" "Anthropic"
  V[LLM_PROVIDER]="$MENU_CHOICE"
}
g_llm_key() { prompt "${V[LLM_PROVIDER]} API key" secret; V[LLM_API_KEY]="$REPLY_VAL"; }
g_model() {
  local hint; hint=$(model_hint)
  note "Model ids change often: $hint is only a suggestion; check the provider docs for the model you want."
  select_menu "Model" "$hint (suggested)" "Other (type it)"
  if ((MENU_INDEX == 0)); then V[LLM_MODEL]="$hint"; else prompt "LLM model id"; V[LLM_MODEL]="$REPLY_VAL"; fi
}
g_price_in() { prompt "Input price, USD per 1M tokens"; V[LLM_INPUT_PRICE_PER_MTOK_USD]="$REPLY_VAL"; }
g_price_out() { prompt "Output price, USD per 1M tokens"; V[LLM_OUTPUT_PRICE_PER_MTOK_USD]="$REPLY_VAL"; }
g_repo() { prompt "Path of your project's repository on this server"; V[REPO_HOST_PATH]="$REPLY_VAL"; }
g_logs() {
  local -a cands=()
  local d c dup
  # never created here: docker would make a missing folder root-owned
  if [[ -d "$HOME/.pm2/logs" ]]; then cands+=("$HOME/.pm2/logs"); fi
  for d in "${V[REPO_HOST_PATH]}/logs" "${V[REPO_HOST_PATH]}"/*/logs; do
    [[ -d "$d" && "$d" != */node_modules/logs && "$d" != */.git/logs ]] || continue
    dup=""
    for c in "${cands[@]+"${cands[@]}"}"; do [[ "$c" == "$d" ]] && dup=1; done
    [[ -n "$dup" ]] || cands+=("$d")
  done
  if ((${#cands[@]} > 0)); then
    select_menu "Folder with your application logs (every *.log in it is exposed)" "${cands[@]}" "Other (type a path)"
    if ((MENU_INDEX < ${#cands[@]})); then V[LOGS_HOST_DIR]="$MENU_CHOICE"; return 0; fi
  fi
  prompt "Path of the logs folder (every *.log in it is exposed; pm2: ~/.pm2/logs)"
  V[LOGS_HOST_DIR]="$REPLY_VAL"
}
g_gh_repo() { prompt "GitHub repository (owner/name)"; V[GITHUB_REPO]="$REPLY_VAL"; }
g_gh_token() { prompt "GitHub token (fine-grained, this repository only)" secret; V[GITHUB_TOKEN]="$REPLY_VAL"; }

# ---------------------------------------------------------------- acquire + validate + save
ask_valid() { # ask_valid KEY validator getter
  local k="$1" validator="$2" getter="$3" tries=0
  while :; do
    if [[ -z "${V[$k]:-}" ]]; then
      if ((INTERACTIVE == 0)); then fail "$k is missing (set the environment variable or run in a terminal)."; fi
      "$getter"
    fi
    ERR="$k is required."
    if [[ -n "${V[$k]:-}" ]]; then
      ERR=""
      if "$validator"; then mark_saved "$k"; return 0; fi
    fi
    drop "$k"
    if ((INTERACTIVE == 0)); then fail "$ERR Nothing was written to $ENV_FILE."; fi
    bad "$ERR"
    tries=$((tries + 1))
    if ((tries >= 3)); then fail "$k was rejected $tries times."; fi
  done
}

# Non-interactive runs check everything that needs no network before the first call.
preflight() {
  local k
  if [[ -z "${V[LOGS_HOST_DIR]:-}" && -d "$HOME/.pm2/logs" ]]; then V[LOGS_HOST_DIR]="$HOME/.pm2/logs"; fi
  for k in TELEGRAM_BOT_TOKEN LLM_PROVIDER LLM_API_KEY LLM_MODEL LLM_INPUT_PRICE_PER_MTOK_USD LLM_OUTPUT_PRICE_PER_MTOK_USD REPO_HOST_PATH LOGS_HOST_DIR; do
    [[ -n "${V[$k]:-}" ]] || fail "$k is missing (set the environment variable or run in a terminal)."
  done
  if [[ -n "${V[GITHUB_REPO]:-}" && -z "${V[GITHUB_TOKEN]:-}" ]]; then
    fail "GITHUB_TOKEN is missing (set the environment variable or run in a terminal)."
  fi
  v_provider || fail "$ERR"
  v_secret TELEGRAM_BOT_TOKEN || fail "$ERR"
  v_secret LLM_API_KEY || fail "$ERR"
  v_model || fail "$ERR"
  v_price_in || fail "$ERR"
  v_price_out || fail "$ERR"
  v_repo_dir || fail "$ERR"
  v_logs_dir || fail "$ERR"
  for k in LLM_BASE_URL GITHUB_BASE_BRANCH DEPLOY_WORKFLOW; do v_nolf "$k" || fail "$ERR"; done
  if [[ -n "${V[GITHUB_REPO]:-}" ]]; then
    v_repo_format || fail "$ERR"
    v_secret GITHUB_TOKEN || fail "$ERR"
  fi
}

step_github() {
  local tries=0
  if [[ -z "${V[GITHUB_REPO]:-}" ]]; then
    if ((INTERACTIVE == 1)) && [[ -z "$HAD_ENV" ]]; then
      select_menu "GitHub integration" "Enable pull requests and deploy" "Skip for now"
      if ((MENU_INDEX != 0)); then note "GitHub skipped: the bot will only investigate (add it later in .env)."; return 0; fi
    else
      note "GitHub: skipped (optional)."
      return 0
    fi
  fi
  while :; do
    ERR=""; REPO_BAD=""
    if [[ -z "${V[GITHUB_REPO]:-}" ]]; then
      if ((INTERACTIVE == 0)); then fail "GITHUB_REPO is missing."; fi
      g_gh_repo
    fi
    if v_repo_format; then
      mark_saved GITHUB_REPO
      if [[ -z "${V[GITHUB_TOKEN]:-}" ]]; then
        if ((INTERACTIVE == 0)); then fail "GITHUB_TOKEN is missing (set the environment variable or run in a terminal)."; fi
        g_gh_token
      fi
      if [[ -z "${V[GITHUB_TOKEN]:-}" ]]; then ERR="GITHUB_TOKEN is required."
      elif v_github; then mark_saved GITHUB_TOKEN; break
      fi
      drop GITHUB_TOKEN
      if [[ -n "$REPO_BAD" ]]; then drop GITHUB_REPO; fi
    else
      drop GITHUB_REPO
    fi
    if ((INTERACTIVE == 0)); then fail "$ERR Nothing was written to $ENV_FILE."; fi
    bad "$ERR"
    tries=$((tries + 1))
    if ((tries >= 3)); then fail "GitHub was rejected $tries times."; fi
  done
  if [[ -z "${V[DEPLOY_WORKFLOW]:-}" && $INTERACTIVE == 1 && -z "$HAD_ENV" ]]; then
    prompt "Deploy workflow file, e.g. deploy.yml (optional, Enter to skip; without it Publish only merges)"
    if [[ -n "$REPLY_VAL" ]]; then V[DEPLOY_WORKFLOW]="$REPLY_VAL"; v_nolf DEPLOY_WORKFLOW && mark_saved DEPLOY_WORKFLOW; fi
  fi
}

resolve_mode() {
  local have_docker=1 major
  command -v docker >/dev/null || have_docker=0
  MODE=$(echo "$MODE" | tr '[:upper:]' '[:lower:]')
  case "$MODE" in "" | docker | local) ;; *) fail "INSTALL_MODE must be docker or local (got: $MODE)." ;; esac
  if [[ -z "$MODE" ]]; then
    if ((INTERACTIVE == 1)) && { ((have_docker == 0)) || [[ ! -f "$ENV_FILE" ]]; }; then
      if ((have_docker == 0)); then
        select_menu "Docker not found" "Continue without Docker (local mode)" "Abort"
        if ((MENU_INDEX != 0)); then echo "Aborted. Install Docker (https://docs.docker.com/engine/install/) and run ./install.sh again." >&2; exit 1; fi
        MODE=local
      else
        select_menu "How do you want to run it?" "Docker (recommended: isolated)" "Local processes (no isolation)"
        if ((MENU_INDEX == 0)); then MODE=docker; else MODE=local; fi
      fi
    else
      MODE=docker
    fi
  fi
  if [[ "$MODE" == docker ]]; then
    ((have_docker == 1)) || fail "Docker is not installed (to run without it: ./install.sh --no-docker)."
  else
    command -v node >/dev/null || fail "Local mode needs Node >= 26 and node was not found (nvm install 26 && nvm use 26)."
    major=$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/')
    if ! [[ "$major" =~ ^[0-9]+$ ]] || ((major < 26)); then
      fail "Local mode needs Node >= 26 (found $(node -v 2>/dev/null || echo none)); run: nvm use 26"
    fi
    command -v pnpm >/dev/null || fail "Local mode needs pnpm (corepack enable, or npm i -g pnpm)."
  fi
}

build_summary() {
  SUMMARY=(
    "oncall-agent is configured ($MODE mode)"
    ""
    "Telegram   bot token validated"
    "LLM        ${V[LLM_PROVIDER]} / ${V[LLM_MODEL]}"
    "Repository ${V[REPO_HOST_PATH]}"
    "Logs       ${V[LOGS_HOST_DIR]} ($LOG_COUNT *.log)"
    "GitHub     ${V[GITHUB_REPO]:-skipped}${V[DEPLOY_WORKFLOW]:+, deploy: ${V[DEPLOY_WORKFLOW]}}"
    "Config     $PWD/$ENV_FILE (0600)"
    ""
  )
}

finish_local() {
  echo
  warn "Local mode has NO isolation: the bot and the worker run as your user and the repository is not mounted read-only."
  echo "  Use a throwaway repository and a GitHub token restricted to it."
  warn "The processes stop when this terminal closes. To keep them running, see \"Without Docker\" in the README (pm2 and systemd examples in docs/deploy/)."
  build_summary
  SUMMARY+=("Next step: ./scripts/run-local.sh" "It starts the three processes and prints the pairing code (/start <code>)." "Send that code to your bot in a private chat.")
  echo
  box "${SUMMARY[@]}"
  if ((INTERACTIVE == 1)); then
    echo
    select_menu "Start it now? (runs ./scripts/run-local.sh)" "Yes, start it now" "No, I will run it later"
    if ((MENU_INDEX == 0)); then exec ./scripts/run-local.sh; fi
  fi
}

write_env() { # only after everything is validated, 0600 from creation
  local tmp k
  tmp=$(umask 077; mktemp ".env.XXXXXX")
  TMPFILES+=("$tmp")
  for k in "${WRITE_KEYS[@]}"; do
    if [[ -n "${V[$k]:-}" ]]; then printf '%s=%s\n' "$k" "${V[$k]}" >> "$tmp"; fi
  done
  chmod 600 "$tmp"
  own "$tmp"
  mv "$tmp" "$ENV_FILE"
  rm -f "$DRAFT"
}

main() {
  local k log_files=() f out code dlog
  cd "$(dirname "${BASH_SOURCE[0]}")"
  while (($#)); do
    case "$1" in
      --no-docker) MODE=local ;;
      --docker) MODE=docker ;;
      -h | --help) echo "Usage: ./install.sh [--no-docker]   (Docker is the default; --no-docker or INSTALL_MODE=local skips compose)"; exit 0 ;;
      *) fail "unknown option: $1 (try --help)." ;;
    esac
    shift
  done
  command -v curl >/dev/null || fail "curl is not installed."
  trap cleanup EXIT
  trap on_signal INT TERM

  show_banner
  if [[ "$EUID" -eq 0 && -n "${SUDO_USER:-}" ]]; then
    warn "Running with sudo is not needed: add your user to the docker group instead. Files will be handed to $SUDO_USER."
  fi

  resolve_mode
  check_readable "$ENV_FILE"
  check_readable "$DRAFT"
  # priority: exported variables > .env > .env.draft
  load_file "$DRAFT" draft
  if [[ -f "$ENV_FILE" ]]; then HAD_ENV=1; fi
  load_file "$ENV_FILE"
  for k in "${KEYS[@]}"; do
    if [[ -n "${!k:-}" ]]; then
      if [[ "${V[$k]:-}" != "${!k}" ]]; then unset "SAVED[$k]"; fi
      V[$k]="${!k}"
      unset "DRAFTED[$k]"
    fi
  done
  if [[ -n "$HAD_ENV" ]]; then note "Found $ENV_FILE: reusing the saved configuration."; fi
  resume_notice
  if ((INTERACTIVE == 0)); then preflight; fi

  step "Telegram bot"
  ask_valid TELEGRAM_BOT_TOKEN v_telegram g_telegram

  step "LLM provider and key"
  ask_valid LLM_PROVIDER v_provider g_provider
  ask_valid LLM_API_KEY v_llm_key g_llm_key

  step "Model and prices"
  ask_valid LLM_MODEL v_model g_model
  if [[ $INTERACTIVE == 1 && ( -z "${V[LLM_INPUT_PRICE_PER_MTOK_USD]:-}" || -z "${V[LLM_OUTPUT_PRICE_PER_MTOK_USD]:-}" ) ]]; then
    note "Prices (USD per 1M tokens): copy them from the provider's pricing page. They drive the cost budgets."
  fi
  ask_valid LLM_INPUT_PRICE_PER_MTOK_USD v_price_in g_price_in
  ask_valid LLM_OUTPUT_PRICE_PER_MTOK_USD v_price_out g_price_out

  step "Your project and logs"
  ask_valid REPO_HOST_PATH v_repo_dir g_repo
  ask_valid LOGS_HOST_DIR v_logs_dir g_logs
  echo "Using logs folder: ${V[LOGS_HOST_DIR]}"
  # every regular *.log file in the folder becomes a log source; an empty folder is a warning, not an error
  for f in "${V[LOGS_HOST_DIR]}"/*.log; do
    if [[ -f "$f" && ! -L "$f" ]]; then log_files+=("${f##*/}"); fi
  done
  if ((${#log_files[@]} == 0)); then
    warn "WARNING: no *.log files in ${V[LOGS_HOST_DIR]}. The bot will have nothing to read until a *.log file exists there (the app may not have logged yet)."
  else
    echo "Found ${#log_files[@]} log file(s) in ${V[LOGS_HOST_DIR]}: $(printf '%s ' "${log_files[@]:0:5}")"
  fi

  step "GitHub (optional)"
  step_github

  LOG_COUNT=${#log_files[@]}
  if [[ "$MODE" == local ]]; then step "Saving the configuration"; else step "Starting oncall-agent"; fi
  write_env
  ok "Wrote $ENV_FILE (0600)"
  if [[ "$MODE" == local ]]; then finish_local; return 0; fi
  dlog=$(umask 077; mktemp)
  TMPFILES+=("$dlog")
  if ! docker compose up -d --build --wait 2>&1 | tee "$dlog"; then
    echo >&2
    if grep -qi 'permission denied' "$dlog" && grep -qi 'docker.sock' "$dlog"; then
      bad "Your user cannot access the Docker socket (permission denied on docker.sock)."
      echo "  Fix: sudo usermod -aG docker ${USER:-$(id -un)}   then log out and back in, and run ./install.sh again." >&2
    else
      bad "docker compose failed (see the output above)."
    fi
    echo "  $ENV_FILE was kept: the next run reuses it and asks nothing again." >&2
    exit 1
  fi
  if ! out=$(docker compose exec -T bot node dist/main/pair.js); then
    fail "could not get the pairing code from the bot container; run ./install.sh again ($ENV_FILE was kept)."
  fi

  build_summary
  echo
  # The pair CLI prints "ALREADY_PAIRED" or "CODE <code>" (older builds: "JA_PAREADO" / "CODIGO <code>").
  if [[ "$out" == ALREADY_PAIRED* || "$out" == JA_PAREADO* ]]; then
    SUMMARY+=("oncall-agent already has an owner: pairing is unchanged.")
    box "${SUMMARY[@]}"
  else
    code="${out#CODE }"; code="${code#CODIGO }"
    SUMMARY+=("Next step: in Telegram, open a private chat with your bot and send:" $'\x01'"    /start $code" ""
              "The code works once. Only whoever uses it becomes the owner; everyone else is ignored.")
    box "${SUMMARY[@]}"
  fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then main "$@"; fi
