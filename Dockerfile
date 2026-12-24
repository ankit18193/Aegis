FROM node:24-bookworm-slim AS workspace
WORKDIR /app
RUN npm install -g pnpm@12.4.2
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/foundation/package.json packages/foundation/
COPY packages/types/package.json packages/types/
COPY packages/contracts/package.json packages/contracts/
COPY packages/config/package.json packages/config/
COPY packages/logger/package.json packages/logger/
COPY packages/agent-runtime/package.json packages/agent-runtime/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/console/package.json apps/console/

FROM workspace AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/ packages/
COPY apps/api/ apps/api/
COPY apps/worker/ apps/worker/
RUN pnpm exec tsc -b apps/api apps/worker && \
    cp -R apps/api/src/db/migrations apps/api/dist/db/ && \
    pnpm --filter @aegis/api deploy --legacy --prod /runtime/api && \
    pnpm --filter @aegis/worker deploy --legacy --prod /runtime/worker

FROM node:24-bookworm-slim AS base
ENV NODE_ENV=production
WORKDIR /app
USER node

FROM base AS worker
COPY --from=build /runtime/worker/ ./
EXPOSE 8080
CMD ["node","dist/main.js"]

FROM base AS api
COPY --from=build /runtime/api/ ./
EXPOSE 3001
CMD ["node","dist/main.js"]
