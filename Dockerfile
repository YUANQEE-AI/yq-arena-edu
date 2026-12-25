# syntax=docker/dockerfile:1
# YQ Arena OS 具身智能教育实训平台 (v2.0.0)
# Ubuntu Server 24.04 LTS / openEuler / Kylin 校内无外网一体机多阶段 Docker 镜像

FROM oven/bun:1.5-debian AS builder
WORKDIR /app

COPY package.json bun.lock tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/sim-engine/package.json packages/sim-engine/
COPY packages/curriculum/package.json packages/curriculum/
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/
COPY apps/tools/package.json apps/tools/

RUN bun install --frozen-lockfile

COPY packages packages
COPY apps/server apps/server
COPY apps/client apps/client
COPY apps/tools apps/tools

RUN bun run --filter @yq-edu/shared build \
 && bun run --filter @yq-edu/sim-engine build \
 && bun run --filter @yq-edu/curriculum build \
 && bun run --filter @yq-edu/server build \
 && bun run --filter @yq-edu/client build

FROM oven/bun:1.5-debian AS prod-deps
WORKDIR /app

# P2-5 / P2-14：复制全部 workspace package.json 以确保 bun.lock 完整性，同时用 --filter 仅安装服务端及共享库运行期依赖，严禁将 apps/client（three/blockly/@sparkjsdev/spark/react 等纯前端依赖）打入生产镜像
COPY package.json bun.lock ./
COPY packages/shared/package.json packages/shared/
COPY packages/sim-engine/package.json packages/sim-engine/
COPY packages/curriculum/package.json packages/curriculum/
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/
COPY apps/tools/package.json apps/tools/

RUN bun install --frozen-lockfile --production --linker=hoisted --filter "@yq-edu/server..."

FROM node:22-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8780 \
    YQ_MODE=production \
    YQ_DATA_DIR=/data/nvme \
    YQ_BACKUP_DIR=/data/backup \
    YQ_STATIC_CLIENT_DIR=/app/apps/client/dist

# 最小化依赖：仅保留运行期 Node 22、生产依赖与 workspace 构建产物（零 devDependencies、零厂商私钥、零测试样本）
COPY --from=prod-deps /app/package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/sim-engine/package.json ./packages/sim-engine/
COPY --from=builder /app/packages/sim-engine/dist ./packages/sim-engine/dist
COPY --from=builder /app/packages/curriculum/package.json ./packages/curriculum/
COPY --from=builder /app/packages/curriculum/dist ./packages/curriculum/dist
COPY --from=builder /app/apps/server/package.json ./apps/server/
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY --from=builder /app/apps/client/dist ./apps/client/dist
COPY deploy/windows ./deploy/windows

RUN mkdir -p /data/nvme /data/backup \
 && chown -R node:node /data/nvme /data/backup

USER node

EXPOSE 8780
EXPOSE 41234/udp

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8780) + '/api/v1/discovery').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/server/dist/index.js"]
