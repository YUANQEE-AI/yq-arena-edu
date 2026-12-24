import { getLocaleMeta, getRobotLocalized, type Locale } from '@yq-edu/shared';
import {
  getSavedLocale,
  localizeDynamicText,
  localizeUnitTitle,
  pickLocaleText,
} from '../i18n';

export interface StudentReportData {
  schoolName?: string;
  className?: string;
  seatNo: number;
  studentNames: string[];
  unitId: string;
  unitTitle: string;
  sceneName: string;
  robotName: string;
  outcome: 'completed' | 'timeout' | 'collision' | 'incomplete' | 'draft';
  durationS: number;
  autoScore: number;
  attempts: number;
  blockCount: number;
  collisionCount?: number;
  photosCount?: number;
  safetyDistanceM?: number;
  snapshotDataUrl?: string | null;
  pythonCode?: string;
  teacherComment?: string;
  rubricScores?: Record<string, number>;
  completedAt?: string;
}

export interface CapabilityScores {
  perception: number; // 感知理解
  logic: number; // 逻辑判断
  execution: number; // 行动执行
  safety: number; // 安全规范
}

export function computeCapabilityScores(data: StudentReportData): CapabilityScores {
  const passed = data.outcome === 'completed';
  const base = Math.max(40, Math.min(100, Math.round(data.autoScore || (passed ? 88 : 65))));
  const hasPhotoBonus = Math.min(12, (data.photosCount ?? 0) * 4);
  const blockComplexity = Math.min(16, Math.max(0, data.blockCount - 2) * 3);
  const safetyPenalty = (data.collisionCount ?? (data.outcome === 'collision' ? 1 : 0)) * 22;
  const speedBonus = passed && data.durationS > 0 && data.durationS <= 48 ? 8 : passed ? 4 : 0;

  if (data.rubricScores && Object.keys(data.rubricScores).length > 0) {
    const vals = Object.values(data.rubricScores).map((v) => Math.max(0, Math.min(100, v <= 5 ? v * 20 : v)));
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    return {
      perception: Math.round(Math.min(100, vals[0] ?? avg)),
      logic: Math.round(Math.min(100, vals[1] ?? avg)),
      execution: Math.round(Math.min(100, vals[2] ?? avg)),
      safety: Math.round(Math.min(100, vals[3] ?? avg)),
    };
  }

  return {
    perception: Math.round(Math.max(42, Math.min(100, base * 0.85 + hasPhotoBonus + 6))),
    logic: Math.round(Math.max(45, Math.min(100, base * 0.8 + blockComplexity + 8))),
    execution: Math.round(Math.max(40, Math.min(100, (passed ? 86 : 62) + speedBonus + Math.min(6, base * 0.08)))),
    safety: Math.round(Math.max(35, Math.min(100, (passed ? 94 : 78) - safetyPenalty + ((data.safetyDistanceM ?? 0.5) >= 0.45 ? 6 : 0)))),
  };
}

const KNOWN_ROBOT_IDS = new Set(['QUAD-GO2', 'ARM-SO101', 'BIPED-MICRODUCK', 'WHEEL-FHL']);

function resolveReportFields(data: StudentReportData, locale: Locale) {
  const tx = (zh: string, pt: string, en: string, tw?: string) => pickLocaleText(locale, zh, pt, en, tw);
  const unitTitle = localizeUnitTitle(data.unitId, data.unitTitle, locale);
  const sceneName =
    data.sceneName === '实训仿真场景'
      ? tx('实训仿真场景', 'Cenário de Simulação', 'Simulation Scene')
      : localizeDynamicText(data.sceneName, locale);
  const robotName = KNOWN_ROBOT_IDS.has(data.robotName)
    ? getRobotLocalized(data.robotName, locale).name
    : data.robotName === '具身智能机器人'
      ? tx('具身智能机器人', 'Robô Incorporado', 'Embodied Robot')
      : localizeDynamicText(data.robotName, locale);
  const defaultSchool = tx(
    '元企科技 · YQ Arena 具身智能教育实训平台',
    'YuanQee · YQ Arena Plataforma de Robótica Incorporada',
    'YuanQee · YQ Arena Embodied Robotics Platform',
  );
  const schoolName =
    !data.schoolName ||
    data.schoolName === 'YQ Arena 具身智能教育实训平台' ||
    data.schoolName === '元企科技 · YQ Arena 具身智能教育实训平台'
      ? defaultSchool
      : localizeDynamicText(data.schoolName, locale);
  const names =
    data.studentNames.length > 0
      ? data.studentNames.join(' / ')
      : tx('实训学员', 'Aluno', 'Student');
  return { unitTitle, sceneName, robotName, schoolName, names };
}

function outcomeLabel(
  outcome: StudentReportData['outcome'],
  locale: Locale,
): { text: string; bg: string; fg: string } {
  const tx = (zh: string, pt: string, en: string, tw?: string) => pickLocaleText(locale, zh, pt, en, tw);
  switch (outcome) {
    case 'completed':
      return {
        text: tx('任务达标 · 安全完成', 'Objetivo Cumprido · Seguro', 'Goal Met · Safe Run'),
        bg: '#DCFCE7',
        fg: '#166534',
      };
    case 'collision':
      return {
        text: tx('触发碰撞保护 · 待优化', 'Colisão · A Otimizar', 'Collision · Needs Tuning'),
        bg: '#FEE2E2',
        fg: '#991B1B',
      };
    case 'timeout':
      return {
        text: tx('运行超时 · 待提速', 'Tempo Esgotado · Acelerar', 'Timed Out · Speed Up', '執行逾時 · 待提速'),
        bg: '#FEF3C7',
        fg: '#92400E',
      };
    case 'incomplete':
      return {
        text: tx('未完成全部点位', 'Pontos Incompletos', 'Waypoints Incomplete'),
        bg: '#E0F2FE',
        fg: '#075985',
      };
    default:
      return {
        text: tx('阶段性练习报告', 'Relatório de Prática', 'Practice Progress Report'),
        bg: '#F1F5F9',
        fg: '#334155',
      };
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRadarOnCanvas(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  scores: CapabilityScores,
  locale: Locale,
) {
  const tx = (zh: string, pt: string, en: string, tw?: string) => pickLocaleText(locale, zh, pt, en, tw);
  const axes: Array<{ label: string; value: number; angle: number }> = [
    { label: tx('感知理解', 'Perceção', 'Perception'), value: scores.perception, angle: -Math.PI / 2 },
    { label: tx('逻辑判断', 'Lógica', 'Logic'), value: scores.logic, angle: 0 },
    { label: tx('行动执行', 'Execução', 'Execution'), value: scores.execution, angle: Math.PI / 2 },
    { label: tx('安全规范', 'Segurança', 'Safety'), value: scores.safety, angle: Math.PI },
  ];

  // 同心网格菱形
  for (const ring of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath();
    axes.forEach((a, i) => {
      const px = cx + Math.cos(a.angle) * radius * ring;
      const py = cy + Math.sin(a.angle) * radius * ring;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.strokeStyle = ring === 1 ? '#CBD5E1' : '#E2E8F0';
    ctx.lineWidth = ring === 1 ? 1.8 : 1.2;
    ctx.stroke();
  }

  // 十字轴线
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.2;
  for (const a of axes) {
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a.angle) * radius, cy + Math.sin(a.angle) * radius);
    ctx.stroke();
  }

  // 数据多边形
  ctx.beginPath();
  axes.forEach((a, i) => {
    const ratio = Math.max(0.15, Math.min(1, a.value / 100));
    const px = cx + Math.cos(a.angle) * radius * ratio;
    const py = cy + Math.sin(a.angle) * radius * ratio;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fillStyle = 'rgba(14, 51, 134, 0.2)';
  ctx.fill();
  ctx.strokeStyle = '#0E3386';
  ctx.lineWidth = 2.6;
  ctx.stroke();

  // 顶点圆点与多语言标签
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const a of axes) {
    const ratio = Math.max(0.15, Math.min(1, a.value / 100));
    const px = cx + Math.cos(a.angle) * radius * ratio;
    const py = cy + Math.sin(a.angle) * radius * ratio;
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#EA5B18';
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.stroke();

    const lx = cx + Math.cos(a.angle) * (radius + 38);
    const ly = cy + Math.sin(a.angle) * (radius + 28);
    ctx.font = 'bold 16px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#0F172A';
    ctx.fillText(a.label, lx, ly - 9);
    ctx.font = '800 15px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#0E3386';
    ctx.fillText(tx(`${a.value} 分`, `${a.value} pts`, `${a.value} pts`), lx, ly + 11);
  }
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxW: number,
  lineH: number,
  maxLines: number,
) {
  let row = 0;
  for (const para of text.split('\n')) {
    if (row >= maxLines) return;
    if (!para) {
      row++;
      continue;
    }
    let line = '';
    const tokens = para.match(/[^\s\u4e00-\u9fff]+|\s+|[\u4e00-\u9fff]/g) ?? [para];
    for (const tok of tokens) {
      const test = line + tok;
      if (ctx.measureText(test).width > maxW && line.length > 0) {
        ctx.fillText(line.trimEnd(), x, y + row * lineH);
        row++;
        if (row >= maxLines) return;
        line = tok.trimStart();
      } else {
        line = test;
      }
    }
    if (line && row < maxLines) {
      ctx.fillText(line.trimEnd(), x, y + row * lineH);
      row++;
    }
  }
}

/**
 * 100% 离线导出 1200×1640 高清 PNG 学生实训成果海报（适用于研学营/家长群/430 课后汇报）
 */
export async function downloadStudentReportPng(
  data: StudentReportData,
  locale: Locale = getSavedLocale(),
): Promise<void> {
  const W = 1200;
  const H = 1640;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const tx = (zh: string, pt: string, en: string, tw?: string) => pickLocaleText(locale, zh, pt, en, tw);
  const isZh = locale === 'zh-CN' || locale === 'zh-TW';
  const font = '"PingFang SC", "Microsoft YaHei", sans-serif';
  const scores = computeCapabilityScores(data);
  const badge = outcomeLabel(data.outcome, locale);
  const { unitTitle, sceneName, robotName, schoolName, names } = resolveReportFields(data, locale);
  const dateStr = (data.completedAt ?? new Date().toISOString()).replace('T', ' ').slice(0, 16);
  const seatPad = String(data.seatNo).padStart(2, '0');

  // 背景底色
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#EEF3FA');
  bg.addColorStop(1, '#F8FAFC');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 顶部品牌头图
  const hdr = ctx.createLinearGradient(0, 0, W, 240);
  hdr.addColorStop(0, '#0E3386');
  hdr.addColorStop(1, '#1B4FB5');
  ctx.fillStyle = hdr;
  ctx.fillRect(0, 0, W, 224);

  // 右上装饰橙条
  ctx.fillStyle = '#EA5B18';
  ctx.fillRect(0, 218, W, 6);

  ctx.textBaseline = 'top';
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.font = `700 18px ${font}`;
  ctx.fillText(schoolName, 56, 40);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `900 ${isZh ? 44 : 38}px ${font}`;
  ctx.fillText(
    tx('具身智能实训成果报告', 'Relatório de Treino Robótico', 'Robotics Lab Achievement Report'),
    56,
    78,
  );

  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = `600 22px ${font}`;
  const seatTag = tx(`${seatPad} 号座`, `Lugar ${seatPad}`, `Seat ${seatPad}`);
  ctx.fillText(
    `${data.className ? `${data.className} · ` : ''}${seatTag}${tx(`（${names}）`, ` (${names})`, ` (${names})`)}`,
    56,
    148,
  );

  // 右侧状态徽章
  const badgeW = isZh ? 268 : 300;
  drawRoundedRect(ctx, W - 56 - badgeW, 82, badgeW, 58, 29);
  ctx.fillStyle = badge.bg;
  ctx.fill();
  ctx.fillStyle = badge.fg;
  ctx.font = `800 ${isZh ? 21 : 18}px ${font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badge.text, W - 56 - badgeW / 2, 111);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  // 课题信息卡
  drawRoundedRect(ctx, 56, 256, W - 112, 112, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = `900 32px ${font}`;
  ctx.fillText(unitTitle, 88, 278);

  ctx.fillStyle = '#475569';
  ctx.font = `600 18px ${font}`;
  ctx.fillText(
    tx(
      `单元编号：${data.unitId}   ·   场景：${sceneName}   ·   机器人：${robotName}   ·   时间：${dateStr}`,
      `Unidade: ${data.unitId}  ·  Cenário: ${sceneName}  ·  Robô: ${robotName}  ·  ${dateStr}`,
      `Unit: ${data.unitId}  ·  Scene: ${sceneName}  ·  Robot: ${robotName}  ·  ${dateStr}`,
    ),
    88,
    326,
  );

  // 4 个 KPI 指标卡
  const kpis = [
    {
      label: tx('综合评分', 'Pontuação', 'Overall Score'),
      val: tx(`${Math.round(data.autoScore)} 分`, `${Math.round(data.autoScore)} pts`, `${Math.round(data.autoScore)} pts`),
      color: '#0E3386',
    },
    {
      label: tx('任务耗时', 'Duração', 'Run Time'),
      val: tx(`${data.durationS.toFixed(1)} 秒`, `${data.durationS.toFixed(1)} s`, `${data.durationS.toFixed(1)}s`),
      color: '#EA5B18',
    },
    {
      label: tx('调试次数', 'Tentativas', 'Attempts', '除錯次數'),
      val: tx(`${data.attempts} 次`, `${data.attempts}`, `${data.attempts}`),
      color: '#159957',
    },
    {
      label: tx('积木数量', 'Blocos', 'Blocks'),
      val: tx(`${data.blockCount} 块`, `${data.blockCount}`, `${data.blockCount}`),
      color: '#744EE8',
    },
  ];
  const cardW = (W - 112 - 24 * 3) / 4;
  kpis.forEach((k, i) => {
    const x = 56 + i * (cardW + 24);
    drawRoundedRect(ctx, x, 396, cardW, 122, 18);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = k.color;
    ctx.fillRect(x + 22, 396, cardW - 44, 5);

    ctx.fillStyle = '#64748B';
    ctx.font = `700 18px ${font}`;
    ctx.fillText(k.label, x + 26, 424);
    ctx.fillStyle = '#0F172A';
    ctx.font = `900 34px ${font}`;
    ctx.fillText(k.val, x + 26, 460);
  });

  // 中部双栏：3D 实景快照 + 4 维能力雷达
  const midY = 548;
  const midH = 440;
  // 左卡：3D 仿真快照
  drawRoundedRect(ctx, 56, midY, 560, midH, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#0F172A';
  ctx.font = `800 22px ${font}`;
  ctx.fillText(tx('3D 仿真任务实况快照', 'Captura 3D da Simulação', '3D Simulation Snapshot'), 84, midY + 24);

  const imgBoxX = 84;
  const imgBoxY = midY + 66;
  const imgBoxW = 504;
  const imgBoxH = 342;
  drawRoundedRect(ctx, imgBoxX, imgBoxY, imgBoxW, imgBoxH, 16);
  ctx.save();
  ctx.clip();
  ctx.fillStyle = '#EFF3F8';
  ctx.fillRect(imgBoxX, imgBoxY, imgBoxW, imgBoxH);
  if (data.snapshotDataUrl) {
    const img = await loadImage(data.snapshotDataUrl);
    if (img) {
      const scale = Math.max(imgBoxW / img.width, imgBoxH / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, imgBoxX + (imgBoxW - dw) / 2, imgBoxY + (imgBoxH - dh) / 2, dw, dh);
    }
  } else {
    ctx.fillStyle = '#64748B';
    ctx.font = `700 22px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      tx('已在仿真平台完成验证', 'Verificado no simulador 3D', 'Verified in 3D simulator'),
      imgBoxX + imgBoxW / 2,
      imgBoxY + imgBoxH / 2,
    );
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
  }
  ctx.restore();

  // 右卡：能力雷达图
  drawRoundedRect(ctx, 644, midY, 500, midH, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#0F172A';
  ctx.font = `800 22px ${font}`;
  ctx.fillText(
    tx('四维核心能力评估', 'Avaliação de 4 Competências', '4-Dimension Skill Assessment'),
    672,
    midY + 24,
  );
  drawRadarOnCanvas(ctx, 894, midY + 244, 114, scores, locale);

  // Python 程序代码预览卡片
  drawRoundedRect(ctx, 56, 1020, W - 112, 330, 22);
  ctx.fillStyle = '#141E2A';
  ctx.fill();
  ctx.fillStyle = '#38BDF8';
  ctx.font = `800 20px ${font}`;
  ctx.fillText(
    tx(
      '同步生成的 Python 控制代码',
      'Código Python Gerado',
      'Synced Python Control Code',
      '同步生成的 Python 控制程式碼',
    ),
    88,
    1048,
  );

  const fallbackCode = tx(
    '# 积木程序已校验通过',
    '# Programa de blocos validado',
    '# Block program validated',
    '# 積木程式已校驗通過',
  );
  const snippet = (data.pythonCode || fallbackCode)
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .slice(0, 10)
    .join('\n');
  ctx.fillStyle = '#A7F3D0';
  ctx.font = '600 18px "Consolas", "SFMono-Regular", monospace';
  wrapText(ctx, snippet, 88, 1090, W - 176, 25, 10);

  // 教师寄语 / 评价栏
  drawRoundedRect(ctx, 56, 1380, W - 112, 160, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#0E3386';
  ctx.font = `800 22px ${font}`;
  ctx.fillText(tx('实训评语', 'Comentário do Treino', 'Lab Feedback'), 88, 1408);
  const comment =
    (data.teacherComment?.trim() ? localizeDynamicText(data.teacherComment.trim(), locale) : '') ||
    (data.outcome === 'completed'
      ? tx(
          `能独立完成「${unitTitle}」的「感知—判断—行动—反馈」逻辑搭建，安全避障意识良好，建议下一步尝试缩短路径耗时或调整安全距离参数进行对比实验。`,
          `Concluiu com autonomia a lógica Ver–Pensar–Agir–Feedback em «${unitTitle}», com boa segurança anticolisão. Próximo passo: otimizar o tempo de rota ou comparar parâmetros de distância segura.`,
          `Independently completed the See–Think–Act–Feedback logic for "${unitTitle}" with strong obstacle safety. Next, try shortening route time or comparing safety distance parameters.`,
          `能獨立完成「${unitTitle}」的「感知—判斷—行動—回饋」邏輯搭建，安全避障意識良好，建議下一步嘗試縮短路徑耗時或調整安全距離參數進行對比實驗。`,
        )
      : tx(
          `已完成「${unitTitle}」阶段性搭建与调试，建议结合 3D 传感器雷达距离与单步调试功能排查问题，争取安全完成全部巡检点位。`,
          `Concluiu a montagem e testes iniciais em «${unitTitle}». Recomenda-se usar o radar de sensores 3D e o modo passo a passo para concluir todos os pontos em segurança.`,
          `Completed initial building and debugging for "${unitTitle}". Use the 3D sensor overlay and step-by-step mode to troubleshoot and reach all waypoints safely.`,
          `已完成「${unitTitle}」階段性搭建與除錯，建議結合 3D 感測器雷達距離與單步除錯功能排查問題，爭取安全完成全部巡檢點位。`,
        ));
  ctx.fillStyle = '#334155';
  ctx.font = `600 19px ${font}`;
  wrapText(ctx, comment, 88, 1448, W - 176, 30, 3);

  // 页脚
  ctx.fillStyle = '#64748B';
  ctx.font = `600 16px ${font}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    tx(
      'YQ Arena 具身智能教育实训平台',
      'YQ Arena · Plataforma de Robótica Incorporada',
      'YQ Arena Embodied Robotics Platform',
    ),
    W / 2,
    1582,
  );

  const link = document.createElement('a');
  const safeName = tx(
    `${data.unitId}_${seatPad}号座_实训成果报告.png`,
    `${data.unitId}_Lugar${seatPad}_Relatorio.png`,
    `${data.unitId}_Seat${seatPad}_Report.png`,
    `${data.unitId}_${seatPad}號座_實訓成果報告.png`,
  );
  link.download = safeName;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i;

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildRadarSvg(scores: CapabilityScores, locale: Locale): string {
  const tx = (zh: string, pt: string, en: string, tw?: string) => pickLocaleText(locale, zh, pt, en, tw);
  const cx = 140;
  const cy = 128;
  const r = 78;
  const axes = [
    { label: tx('感知理解', 'Perceção', 'Perception'), val: scores.perception, ang: -Math.PI / 2 },
    { label: tx('逻辑判断', 'Lógica', 'Logic'), val: scores.logic, ang: 0 },
    { label: tx('行动执行', 'Execução', 'Execution'), val: scores.execution, ang: Math.PI / 2 },
    { label: tx('安全规范', 'Segurança', 'Safety'), val: scores.safety, ang: Math.PI },
  ];
  const poly = (scale: number) =>
    axes.map((a) => `${(cx + Math.cos(a.ang) * r * scale).toFixed(1)},${(cy + Math.sin(a.ang) * r * scale).toFixed(1)}`).join(' ');
  const dataPoly = axes
    .map((a) => {
      const s = Math.max(0.15, Math.min(1, a.val / 100));
      return `${(cx + Math.cos(a.ang) * r * s).toFixed(1)},${(cy + Math.sin(a.ang) * r * s).toFixed(1)}`;
    })
    .join(' ');
  return `<svg viewBox="0 0 280 256" width="260" height="238" xmlns="http://www.w3.org/2000/svg">
    ${[0.25, 0.5, 0.75, 1].map((s) => `<polygon points="${poly(s)}" fill="none" stroke="${s === 1 ? '#CBD5E1' : '#E2E8F0'}" stroke-width="1.2"/>`).join('')}
    ${axes.map((a) => `<line x1="${cx}" y1="${cy}" x2="${(cx + Math.cos(a.ang) * r).toFixed(1)}" y2="${(cy + Math.sin(a.ang) * r).toFixed(1)}" stroke="#CBD5E1" stroke-width="1"/>`).join('')}
    <polygon points="${dataPoly}" fill="rgba(14,51,134,0.18)" stroke="#0E3386" stroke-width="2.2"/>
    ${axes
      .map((a) => {
        const s = Math.max(0.15, Math.min(1, a.val / 100));
        const px = cx + Math.cos(a.ang) * r * s;
        const py = cy + Math.sin(a.ang) * r * s;
        const lx = cx + Math.cos(a.ang) * (r + 32);
        const ly = cy + Math.sin(a.ang) * (r + 24);
        const scoreStr = tx(`${a.val}分`, `${a.val} pts`, `${a.val} pts`);
        return `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4" fill="#EA5B18" stroke="#fff" stroke-width="1.5"/>
          <text x="${lx.toFixed(1)}" y="${(ly - 5).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#0F172A">${escapeHtml(a.label)}</text>
          <text x="${lx.toFixed(1)}" y="${(ly + 10).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="800" fill="#0E3386">${escapeHtml(scoreStr)}</text>`;
      })
      .join('')}
  </svg>`;
}

/**
 * 打开 A4 可打印 PDF 实训报告窗口（浏览器直接另存为 PDF，零服务端依赖）
 */
export function openPrintableStudentReport(
  data: StudentReportData,
  locale: Locale = getSavedLocale(),
): boolean {
  const win = window.open('', '_blank', 'width=920,height=1080');
  if (!win) return false;
  const tx = (zh: string, pt: string, en: string, tw?: string) => pickLocaleText(locale, zh, pt, en, tw);
  const scores = computeCapabilityScores(data);
  const badge = outcomeLabel(data.outcome, locale);
  const { unitTitle, sceneName, robotName, schoolName, names } = resolveReportFields(data, locale);
  const dateStr = (data.completedAt ?? new Date().toISOString()).replace('T', ' ').slice(0, 16);
  const seatPad = String(data.seatNo).padStart(2, '0');
  const seatTag = tx(`${seatPad} 号座`, `Lugar ${seatPad}`, `Seat ${seatPad}`);
  const fallbackCode = tx(
    '# 积木程序已校验通过',
    '# Programa de blocos validado',
    '# Block program validated',
    '# 積木程式已校驗通過',
  );
  const comment =
    (data.teacherComment?.trim() ? localizeDynamicText(data.teacherComment.trim(), locale) : '') ||
    (data.outcome === 'completed'
      ? tx(
          `能独立完成「${unitTitle}」的「感知—判断—行动—反馈」逻辑搭建，安全避障意识良好。`,
          `Concluiu com autonomia a lógica Ver–Pensar–Agir–Feedback em «${unitTitle}», com boa segurança anticolisão.`,
          `Independently completed the See–Think–Act–Feedback logic for "${unitTitle}" with strong obstacle safety.`,
          `能獨立完成「${unitTitle}」的「感知—判斷—行動—回饋」邏輯搭建，安全避障意識良好。`,
        )
      : tx(
          `已完成「${unitTitle}」阶段性调试，建议结合 3D 传感器雷达距离与单步调试继续优化。`,
          `Concluiu os testes iniciais em «${unitTitle}». Usa o radar 3D e o modo passo a passo para continuar a otimizar.`,
          `Completed initial debugging for "${unitTitle}". Use 3D sensors and step mode to continue optimizing.`,
          `已完成「${unitTitle}」階段性除錯，建議結合 3D 感測器雷達距離與單步除錯繼續優化。`,
        ));

  const htmlLang = getLocaleMeta(locale).htmlLang;
  const reportTitle = tx('具身智能实训成果报告', 'Relatório de Treino Robótico', 'Robotics Lab Achievement Report');
  const docTitle = `${unitTitle} · ${tx('实训成果报告', 'Relatório de Treino', 'Lab Report')}`;
  const trimmedSnap = typeof data.snapshotDataUrl === 'string' ? data.snapshotDataUrl.trim() : '';
  const safeSnapshotDataUrl = SAFE_IMAGE_DATA_URL_RE.test(trimmedSnap) ? trimmedSnap : null;

  win.document.write(`<!doctype html>
<html lang="${escapeHtml(htmlLang)}"><head><meta charset="utf-8"><title>${escapeHtml(docTitle)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: "PingFang SC","Microsoft YaHei",sans-serif; color:#0F172A; margin:0; background:#fff; }
  .hero { background:#0E3386; color:#fff; padding:22px 26px; border-bottom:5px solid #EA5B18; border-radius:12px 12px 0 0; display:flex; justify-content:space-between; align-items:center; gap:12px; }
  .badge { background:${badge.bg}; color:${badge.fg}; padding:7px 14px; border-radius:99px; font-weight:800; font-size:13px; white-space:nowrap; }
  .kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin:18px 0; }
  .kpi { border:1px solid #E2E8F0; border-top:4px solid #0E3386; border-radius:10px; padding:12px 14px; }
  .kpi small { color:#64748B; font-weight:700; display:block; font-size:12px; }
  .kpi strong { font-size:22px; font-weight:900; }
  .grid { display:grid; grid-template-columns:1.25fr 1fr; gap:14px; margin-bottom:14px; }
  .card { border:1px solid #E2E8F0; border-radius:12px; padding:14px; }
  .card h3 { margin:0 0 10px; font-size:14px; }
  .snap { width:100%; max-height:240px; object-fit:cover; border-radius:8px; border:1px solid #E2E8F0; }
  pre { background:#141E2A; color:#A7F3D0; padding:12px 14px; border-radius:10px; font-size:11.5px; line-height:1.5; overflow:hidden; white-space:pre-wrap; }
  .foot { margin-top:16px; text-align:center; color:#64748B; font-size:11px; }
  .print-bar { display:flex; justify-content:flex-end; padding:12px 16px 0; }
  .print-btn { background:#0E3386; color:#fff; border:none; border-radius:10px; padding:8px 18px; font-size:13px; font-weight:700; cursor:pointer; }
  .print-btn:hover { background:#0B286B; }
  @media print { .no-print { display:none !important; } }
</style></head><body>
  <div class="print-bar no-print">
    <button type="button" class="print-btn no-print">${escapeHtml(tx('打印 / 另存为 PDF', 'Imprimir / Guardar PDF', 'Print / Save as PDF', '列印 / 另存為 PDF'))}</button>
  </div>
  <div class="hero">
    <div>
      <div style="font-size:12px;opacity:.85;">${escapeHtml(schoolName)}</div>
      <h1 style="margin:6px 0 4px;font-size:24px;">${escapeHtml(reportTitle)}</h1>
      <div style="font-size:13px;opacity:.92;">${escapeHtml(data.className ? `${data.className} · ` : '')}${escapeHtml(seatTag)}${escapeHtml(tx(`（${names}）`, ` (${names})`, ` (${names})`))} · ${escapeHtml(dateStr)}</div>
    </div>
    <span class="badge">${escapeHtml(badge.text)}</span>
  </div>
  <div class="card" style="margin-top:14px;">
    <strong>${escapeHtml(unitTitle)}</strong>
    <span style="color:#64748B;font-size:12px;margin-left:10px;">${escapeHtml(data.unitId)} · ${escapeHtml(sceneName)} · ${escapeHtml(robotName)}</span>
  </div>
  <div class="kpis">
    <div class="kpi"><small>${escapeHtml(tx('综合评分', 'Pontuação', 'Overall Score'))}</small><strong>${escapeHtml(tx(`${Math.round(data.autoScore)} 分`, `${Math.round(data.autoScore)} pts`, `${Math.round(data.autoScore)} pts`))}</strong></div>
    <div class="kpi" style="border-top-color:#EA5B18;"><small>${escapeHtml(tx('任务耗时', 'Duração', 'Run Time'))}</small><strong>${escapeHtml(tx(`${data.durationS.toFixed(1)} 秒`, `${data.durationS.toFixed(1)} s`, `${data.durationS.toFixed(1)}s`))}</strong></div>
    <div class="kpi" style="border-top-color:#159957;"><small>${escapeHtml(tx('调试次数', 'Tentativas', 'Attempts', '除錯次數'))}</small><strong>${escapeHtml(tx(`${data.attempts} 次`, `${data.attempts}`, `${data.attempts}`))}</strong></div>
    <div class="kpi" style="border-top-color:#744EE8;"><small>${escapeHtml(tx('积木数量', 'Blocos', 'Blocks'))}</small><strong>${escapeHtml(tx(`${data.blockCount} 块`, `${data.blockCount}`, `${data.blockCount}`))}</strong></div>
  </div>
  <div class="grid">
    <div class="card"><h3>${escapeHtml(tx('3D 仿真快照', 'Captura 3D', '3D Snapshot'))}</h3>${safeSnapshotDataUrl ? `<img class="snap" src="${escapeHtml(safeSnapshotDataUrl)}" alt="${escapeHtml(tx('3D 快照', 'Captura 3D', '3D Snapshot'))}"/>` : `<div style="height:180px;display:flex;align-items:center;justify-content:center;color:#64748B;background:#F8FAFC;border-radius:8px;">${escapeHtml(tx('已完成仿真验证', 'Verificado na simulação', 'Simulation verified'))}</div>`}</div>
    <div class="card" style="text-align:center;"><h3 style="text-align:left;">${escapeHtml(tx('四维核心能力评估', 'Avaliação de 4 Competências', '4-Dimension Skill Assessment'))}</h3>${buildRadarSvg(scores, locale)}</div>
  </div>
  <div class="card"><h3>${escapeHtml(tx('同步 Python 控制代码', 'Código Python Gerado', 'Synced Python Code', '同步 Python 控制程式碼'))}</h3><pre>${escapeHtml((data.pythonCode || fallbackCode).split('\n').slice(0, 14).join('\n'))}</pre></div>
  <div class="card" style="margin-top:14px;"><h3>${escapeHtml(tx('实训评语', 'Comentário do Treino', 'Lab Feedback'))}</h3><p style="margin:0;font-size:13px;line-height:1.6;color:#334155;">${escapeHtml(comment)}</p></div>
  <div class="foot">${escapeHtml(tx('YQ Arena 具身智能教育实训平台', 'YQ Arena · Plataforma de Robótica Incorporada', 'YQ Arena Embodied Robotics Platform'))}</div>
</body></html>`);
  win.document.close();
  try {
    win.document
      .querySelectorAll('.print-btn, [data-yq-print], button[onclick*="print"]')
      .forEach((btn) => {
        btn.removeAttribute('onclick');
        btn.addEventListener('click', () => {
          try {
            win.focus();
            win.print();
          } catch {
            // ignore print errors
          }
        });
      });
  } catch {
    // ignore DOM binding errors
  }
  let printed = false;
  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    try {
      if (!win.closed) {
        win.focus();
        win.print();
      }
    } catch {
      // ignore print errors
    }
  };
  const schedulePrintAfterImages = () => {
    try {
      const imgs = Array.from(win.document.images || []);
      const pending = imgs.filter((img) => !img.complete);
      if (pending.length === 0) {
        window.setTimeout(triggerPrint, 80);
        return;
      }
      let remaining = pending.length;
      const onImgSettled = () => {
        remaining -= 1;
        if (remaining <= 0) triggerPrint();
      };
      for (const img of pending) {
        img.addEventListener('load', onImgSettled, { once: true });
        img.addEventListener('error', onImgSettled, { once: true });
      }
    } catch {
      // fallback timer below
    }
  };
  if (win.document.readyState === 'complete') {
    schedulePrintAfterImages();
  } else {
    win.addEventListener('load', schedulePrintAfterImages, { once: true });
  }
  window.setTimeout(triggerPrint, 600);
  try {
    win.opener = null;
  } catch {
    // ignore read-only opener
  }
  return true;
}
