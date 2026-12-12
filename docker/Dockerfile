# syntax=docker/dockerfile:1
# One base image and three targets: bot, worker and logs-mcp (see docker-compose.yaml).
# The build is tsup (CommonJS, dependencies external), so the runtime needs prod node_modules.

FROM node:26-slim AS build
WORKDIR /app
ENV HUSKY=0
# Node 26 does not ship corepack
RUN npm install -g pnpm@9.11.0
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsup.config.ts ./
COPY src ./src
RUN pnpm build

FROM node:26-slim AS deps
WORKDIR /app
RUN npm install -g pnpm@9.11.0
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod --ignore-scripts

FROM node:26-slim AS base
WORKDIR /app
ENV NODE_ENV=production
# small young generation: about 10 MB less per process, no visible cost for this workload
ENV NODE_OPTIONS=--max-semi-space-size=1
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# writable folders (they become volumes in compose); the rest of the filesystem stays read-only
# /data: bot database (bot) or session histories (worker); each service mounts its own volume there
RUN mkdir -p /data /workspaces && chown node:node /data /workspaces
USER node

FROM base AS logs-mcp
CMD ["node", "dist/main/logs-mcp.js"]

FROM base AS bot
USER root
# the bot clones the repository and pushes; it is the only image with git and the GitHub token
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
USER node
CMD ["node", "dist/main/bot.js"]

FROM base AS worker
# no extra tooling: the agent loop talks to the LLM provider over plain HTTPS; no GitHub or Telegram token here
CMD ["node", "dist/main/worker.js"]
