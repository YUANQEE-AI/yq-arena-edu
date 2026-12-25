import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import staticPlugin from '@fastify/static';
import { createServerContext, isAllowedCorsOrigin, isPeerTrustedByProxyConfig, isSameOriginWs } from './context.js';
export { isAllowedCorsOrigin, isPeerTrustedByProxyConfig, isSameOriginWs };
import { ArenaDatabase } from './db.js';
import { registerWsRoutes } from './routes/ws.js';
import { registerDiscoverySeatRoutes } from './routes/discovery-seats.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerStudentRoutes } from './routes/student.js';
import { registerCurriculumRoutes } from './routes/curriculum-resources.js';
import { registerClassesPlansRoutes } from './routes/classes-plans.js';
import { registerSessionsShowcaseRoutes } from './routes/sessions-showcase.js';
import { registerRecordsExportsRoutes } from './routes/records-exports.js';
import { registerAdminRoutes } from './routes/admin.js';

export interface CreateServerOptions {
  dataDir: string;
  backupDir?: string;
  freshInstall?: boolean;
  productionMode?: boolean;
  vendorPublicKeyPem?: string;
  serverSerial?: string;
  staticClientDir?: string;
  logger?: boolean;
}

export function resolveTrustProxyConfig(): boolean | string[] {
  if (process.env.YQ_TRUST_PROXY !== '1') return false;
  const raw = (process.env.YQ_TRUSTED_PROXIES ?? '').trim();
  if (!raw) return ['127.0.0.1', '::1'];
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : ['127.0.0.1', '::1'];
}

export interface ServerBundle {
  app: FastifyInstance;
  db: ArenaDatabase;
}

export async function createArenaServer(opts: CreateServerOptions): Promise<ServerBundle> {
  const db = new ArenaDatabase(opts.dataDir, {
    freshInstall: opts.freshInstall,
    productionMode: opts.productionMode,
    vendorPublicKeyPem: opts.vendorPublicKeyPem,
    serverSerial: opts.serverSerial,
    backupDir: opts.backupDir,
  });
  const trustProxyConfig = resolveTrustProxyConfig();
  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 32 * 1024 * 1024,
    trustProxy: trustProxyConfig,
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      cb(null, isAllowedCorsOrigin(origin));
    },
    credentials: true,
  });
  await app.register(multipart, { limits: { fileSize: 30 * 1024 * 1024 } });
  await app.register(websocket);

  // PRD V2.0 2.1：自动静默热更新版本头 + P3 基线安全响应头
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'SAMEORIGIN');
    try {
      const ver = db.getConfig().server_version;
      reply.header('X-App-Version', ver);
    } catch {
      // ignore if db momentarily closed during backup restore
    }
    return payload;
  });

  const ctx = createServerContext(db, { trustProxyConfig });

  // 校端联网时定期向 Spring Boot 总部云控中心拉取策略与待执行指令（支持后台配置动态生效，纯离线模式自动静默跳过）
  let cloudSyncTimer: ReturnType<typeof setInterval> | null = null;
  if (process.env.NODE_ENV !== 'test') {
    if (ctx.cloudControl.isConfigured()) {
      void ctx.cloudControl.syncWithHq({ silent: true });
    }
    cloudSyncTimer = setInterval(() => {
      if (ctx.cloudControl.isConfigured()) {
        void ctx.cloudControl.syncWithHq({ silent: true });
      }
    }, 20_000);
    cloudSyncTimer.unref?.();
  }

  registerWsRoutes(app, ctx);
  registerDiscoverySeatRoutes(app, ctx);
  registerAuthRoutes(app, ctx);
  registerStudentRoutes(app, ctx);
  registerCurriculumRoutes(app, ctx);
  registerClassesPlansRoutes(app, ctx);
  registerSessionsShowcaseRoutes(app, ctx);
  registerRecordsExportsRoutes(app, ctx);
  registerAdminRoutes(app, ctx);

  // 静态托管客户端构建产物（单进程私有化交付；index.html 禁用缓存实现自动静默热更新，带哈希静态资源长缓存 + preCompressed）
  if (opts.staticClientDir && fs.existsSync(opts.staticClientDir)) {
    await app.register(staticPlugin, {
      root: opts.staticClientDir,
      prefix: '/',
      preCompressed: true,
      cacheControl: false,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/ws')) {
        return reply.code(404).send({ ok: false, message: '接口不存在' });
      }
      reply.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      return reply.sendFile('index.html');
    });
  }

  app.addHook('onClose', async () => {
    if (cloudSyncTimer) {
      clearInterval(cloudSyncTimer);
      cloudSyncTimer = null;
    }
    for (const c of Array.from(ctx.wsClients)) {
      try {
        c.socket.close?.(1001, 'Server shutting down');
      } catch {
        // ignore
      }
    }
    ctx.wsClients.clear();
  });

  return { app, db };
}
