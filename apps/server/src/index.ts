import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createArenaServer } from './app.js';
import { getLanIpAddresses, startLanDiscoveryResponder } from './discovery.js';

async function main() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const port = Number(process.env.PORT ?? 8780);
  const host = process.env.HOST ?? '0.0.0.0';
  const productionMode = process.env.YQ_MODE === 'production';
  const dataDir = process.env.YQ_DATA_DIR
    ? path.resolve(process.env.YQ_DATA_DIR)
    : path.resolve(__dirname, '../../../data/server');
  const backupDir = process.env.YQ_BACKUP_DIR ? path.resolve(process.env.YQ_BACKUP_DIR) : undefined;
  const freshInstall = productionMode ? true : process.env.FRESH_INSTALL === '1';
  const staticClientDir = process.env.YQ_STATIC_CLIENT_DIR
    ? path.resolve(process.env.YQ_STATIC_CLIENT_DIR)
    : path.resolve(__dirname, '../../client/dist');

  const { app, db } = await createArenaServer({
    dataDir,
    backupDir,
    freshInstall,
    productionMode,
    staticClientDir,
    logger: false,
  });

  const discovery = startLanDiscoveryResponder({
    httpPort: port,
    getServerInfo: () => {
      const c = db.getConfig();
      return {
        server_serial: c.server_serial,
        school_name: c.school_name,
        venue_name: c.venue_name,
        version: c.server_version,
        setup_completed: c.setup_completed,
      };
    },
  });

  // SV-10 每日自动备份定时器（轻量校内守护）
  const dailyBackupTimer = setInterval(() => {
    try {
      db.createEncryptedBackup('auto');
    } catch {
      // ignore background errors
    }
  }, 24 * 60 * 60 * 1000);

  await app.listen({ port, host });
  const cfg = db.getConfig();
  const ips = getLanIpAddresses();

  console.log('══════════════════════════════════════════════════════════════');
  console.log(
    `  YQ Arena 具身智能教育实训平台 · 校内预装服务器 v${cfg.server_version} [${productionMode ? '正式商业版' : '测试模式'}]`,
  );
  console.log(`  设备序列号：${cfg.server_serial}（${cfg.school_name} · ${cfg.venue_name}）`);
  console.log(`  本机地址：  http://127.0.0.1:${port}`);
  console.log(`  局域网地址：http://${ips[0]}:${port}  (UDP 发现端口 41234)`);
  console.log(`  数据目录：  ${dataDir} | 备份目录：${db.backupDir}`);
  if (!cfg.setup_completed) {
    if (productionMode) {
      console.log(`  [等待激活] 首次初始化凭据已写入：${db.firstRunPasswordFile}`);
    } else {
      console.log(`  [首次设置模式] 一次性初始密码：${cfg.initial_admin_otp}`);
    }
  } else if (!productionMode) {
    console.log('  默认测试账号：教师 teacher / teacher123 | 管理员 admin / admin123');
    console.log('  默认进行中课堂班级码：2027（三年级（2）班 · 07 号座张同学/李同学）');
  }
  console.log('══════════════════════════════════════════════════════════════');

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(dailyBackupTimer);
    try {
      discovery.close();
    } catch {
      // ignore
    }
    try {
      await app.close();
    } catch {
      // ignore
    }
    try {
      db.db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('校内服务器启动失败:', err);
  process.exit(1);
});
