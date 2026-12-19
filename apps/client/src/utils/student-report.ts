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

function outcomeLabel(outcome: StudentReportData['outcome']): { text: string; bg: string; fg: string } {
  switch (outcome) {
    case 'completed':
      return { text: '任务达标 · 安全完成', bg: '#DCFCE7', fg: '#166534' };
    case 'collision':
      return { text: '触发碰撞保护 · 待优化', bg: '#FEE2E2', fg: '#991B1B' };
    case 'timeout':
      return { text: '运行超时 · 待提速', bg: '#FEF3C7', fg: '#92400E' };
    case 'incomplete':
      return { text: '未完成全部点位', bg: '#E0F2FE', fg: '#075985' };
    default:
      return { text: '阶段性练习报告', bg: '#F1F5F9', fg: '#334155' };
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
) {
  const axes: Array<{ label: string; value: number; angle: number }> = [
    { label: '感知理解', value: scores.perception, angle: -Math.PI / 2 },
    { label: '逻辑判断', value: scores.logic, angle: 0 },
    { label: '行动执行', value: scores.execution, angle: Math.PI / 2 },
    { label: '安全规范', value: scores.safety, angle: Math.PI },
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

  // 顶点圆点与中文标签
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

    const lx = cx + Math.cos(a.angle) * (radius + 34);
    const ly = cy + Math.sin(a.angle) * (radius + 28);
    ctx.font = 'bold 16px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#0F172A';
    ctx.fillText(a.label, lx, ly - 9);
    ctx.font = '800 15px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#0E3386';
    ctx.fillText(`${a.value} 分`, lx, ly + 11);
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
  let line = '';
  let row = 0;
  for (const ch of text) {
    if (ch === '\n') {
      ctx.fillText(line, x, y + row * lineH);
      line = '';
      row++;
      if (row >= maxLines) return;
      continue;
    }
    const test = line + ch;
    if (ctx.measureText(test).width > maxW && line.length > 0) {
      ctx.fillText(line, x, y + row * lineH);
      line = ch;
      row++;
      if (row >= maxLines) return;
    } else {
      line = test;
    }
  }
  if (line && row < maxLines) ctx.fillText(line, x, y + row * lineH);
}

/**
 * 100% 离线导出 1200×1640 高清 PNG 学生实训成果海报（适用于研学营/家长群/430 课后汇报）
 */
export async function downloadStudentReportPng(data: StudentReportData): Promise<void> {
  const W = 1200;
  const H = 1640;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const font = '"PingFang SC", "Microsoft YaHei", sans-serif';
  const scores = computeCapabilityScores(data);
  const badge = outcomeLabel(data.outcome);
  const dateStr = (data.completedAt ?? new Date().toISOString()).replace('T', ' ').slice(0, 16);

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
  ctx.fillText(data.schoolName || '元企科技 · YQ Arena OS 具身智能教育实训平台', 56, 40);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `900 44px ${font}`;
  ctx.fillText('具身智能实训成果报告', 56, 78);

  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = `600 22px ${font}`;
  const seatTag = `${String(data.seatNo).padStart(2, '0')} 号座`;
  const names = data.studentNames.length > 0 ? data.studentNames.join(' / ') : '实训学员';
  ctx.fillText(`${data.className ? `${data.className} · ` : ''}${seatTag}（${names}）`, 56, 148);

  // 右侧状态徽章
  drawRoundedRect(ctx, W - 310, 82, 254, 58, 29);
  ctx.fillStyle = badge.bg;
  ctx.fill();
  ctx.fillStyle = badge.fg;
  ctx.font = `800 21px ${font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badge.text, W - 183, 111);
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
  ctx.fillText(`${data.unitTitle}`, 88, 278);

  ctx.fillStyle = '#475569';
  ctx.font = `600 19px ${font}`;
  ctx.fillText(`单元编号：${data.unitId}   ·   场景：${data.sceneName}   ·   机器人：${data.robotName}   ·   时间：${dateStr}`, 88, 326);

  // 4 个 KPI 指标卡
  const kpis = [
    { label: '综合评分', val: `${Math.round(data.autoScore)} 分`, color: '#0E3386' },
    { label: '任务耗时', val: `${data.durationS.toFixed(1)} 秒`, color: '#EA5B18' },
    { label: '调试次数', val: `${data.attempts} 次`, color: '#159957' },
    { label: '积木数量', val: `${data.blockCount} 块`, color: '#744EE8' },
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
  ctx.fillText('3D 仿真任务实况快照', 84, midY + 24);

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
    ctx.fillText('已在仿真平台完成验证', imgBoxX + imgBoxW / 2, imgBoxY + imgBoxH / 2);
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
  ctx.fillText('四维核心能力评估', 672, midY + 24);
  drawRadarOnCanvas(ctx, 894, midY + 244, 118, scores);

  // Python 程序代码预览卡片
  drawRoundedRect(ctx, 56, 1020, W - 112, 330, 22);
  ctx.fillStyle = '#141E2A';
  ctx.fill();
  ctx.fillStyle = '#38BDF8';
  ctx.font = `800 20px ${font}`;
  ctx.fillText('同步生成的 Python 控制代码', 88, 1048);

  const snippet = (data.pythonCode || '# 积木程序已校验通过')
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
  ctx.fillText('实训评语', 88, 1408);
  const comment =
    data.teacherComment?.trim() ||
    (data.outcome === 'completed'
      ? `能独立完成「${data.unitTitle}」的「感知—判断—行动—反馈」逻辑搭建，安全避障意识良好，建议下一步尝试缩短路径耗时或调整安全距离参数进行对比实验。`
      : `已完成「${data.unitTitle}」阶段性搭建与调试，建议结合 3D 传感器雷达距离与单步调试功能排查问题，争取安全完成全部巡检点位。`);
  ctx.fillStyle = '#334155';
  ctx.font = `600 20px ${font}`;
  wrapText(ctx, comment, 88, 1448, W - 176, 32, 3);

  // 页脚
  ctx.fillStyle = '#64748B';
  ctx.font = `600 16px ${font}`;
  ctx.textAlign = 'center';
  ctx.fillText('YQ Arena OS 具身智能教育实训平台 · 本地离线生成（未上传任何个人隐私数据）', W / 2, 1582);

  const link = document.createElement('a');
  const safeName = `${data.unitId}_${String(data.seatNo).padStart(2, '0')}号座_实训成果报告.png`;
  link.download = safeName;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildRadarSvg(scores: CapabilityScores): string {
  const cx = 140;
  const cy = 128;
  const r = 82;
  const axes = [
    { label: '感知理解', val: scores.perception, ang: -Math.PI / 2 },
    { label: '逻辑判断', val: scores.logic, ang: 0 },
    { label: '行动执行', val: scores.execution, ang: Math.PI / 2 },
    { label: '安全规范', val: scores.safety, ang: Math.PI },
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
        const lx = cx + Math.cos(a.ang) * (r + 30);
        const ly = cy + Math.sin(a.ang) * (r + 24);
        return `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4" fill="#EA5B18" stroke="#fff" stroke-width="1.5"/>
          <text x="${lx.toFixed(1)}" y="${(ly - 5).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#0F172A">${a.label}</text>
          <text x="${lx.toFixed(1)}" y="${(ly + 10).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="800" fill="#0E3386">${a.val}分</text>`;
      })
      .join('')}
  </svg>`;
}

/**
 * 打开 A4 可打印 PDF 实训报告窗口（浏览器直接另存为 PDF，零服务端依赖）
 */
export function openPrintableStudentReport(data: StudentReportData): boolean {
  const win = window.open('', '_blank', 'width=920,height=1080');
  if (!win) return false;
  const scores = computeCapabilityScores(data);
  const badge = outcomeLabel(data.outcome);
  const dateStr = (data.completedAt ?? new Date().toISOString()).replace('T', ' ').slice(0, 16);
  const names = data.studentNames.length > 0 ? data.studentNames.join(' / ') : '实训学员';
  const comment =
    data.teacherComment?.trim() ||
    (data.outcome === 'completed'
      ? `能独立完成「${data.unitTitle}」的「感知—判断—行动—反馈」逻辑搭建，安全避障意识良好。`
      : `已完成「${data.unitTitle}」阶段性调试，建议结合 3D 传感器雷达距离与单步调试继续优化。`);

  win.document.write(`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(data.unitTitle)} · 实训成果报告</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: "PingFang SC","Microsoft YaHei",sans-serif; color:#0F172A; margin:0; background:#fff; }
  .hero { background:#0E3386; color:#fff; padding:22px 26px; border-bottom:5px solid #EA5B18; border-radius:12px 12px 0 0; display:flex; justify-content:space-between; align-items:center; }
  .badge { background:${badge.bg}; color:${badge.fg}; padding:7px 14px; border-radius:99px; font-weight:800; font-size:13px; }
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
</style></head><body>
  <div class="hero">
    <div>
      <div style="font-size:12px;opacity:.85;">${escapeHtml(data.schoolName || '元企科技 · YQ Arena OS 具身智能教育实训平台')}</div>
      <h1 style="margin:6px 0 4px;font-size:26px;">具身智能实训成果报告</h1>
      <div style="font-size:13px;opacity:.92;">${escapeHtml(data.className ? `${data.className} · ` : '')}${String(data.seatNo).padStart(2, '0')} 号座（${escapeHtml(names)}） · ${escapeHtml(dateStr)}</div>
    </div>
    <span class="badge">${escapeHtml(badge.text)}</span>
  </div>
  <div class="card" style="margin-top:14px;">
    <strong>${escapeHtml(data.unitTitle)}</strong>
    <span style="color:#64748B;font-size:12px;margin-left:10px;">${escapeHtml(data.unitId)} · ${escapeHtml(data.sceneName)} · ${escapeHtml(data.robotName)}</span>
  </div>
  <div class="kpis">
    <div class="kpi"><small>综合评分</small><strong>${Math.round(data.autoScore)} 分</strong></div>
    <div class="kpi" style="border-top-color:#EA5B18;"><small>任务耗时</small><strong>${data.durationS.toFixed(1)} 秒</strong></div>
    <div class="kpi" style="border-top-color:#159957;"><small>调试次数</small><strong>${data.attempts} 次</strong></div>
    <div class="kpi" style="border-top-color:#744EE8;"><small>积木数量</small><strong>${data.blockCount} 块</strong></div>
  </div>
  <div class="grid">
    <div class="card"><h3>3D 仿真快照</h3>${data.snapshotDataUrl ? `<img class="snap" src="${data.snapshotDataUrl}" alt="3D快照"/>` : `<div style="height:180px;display:flex;align-items:center;justify-content:center;color:#64748B;background:#F8FAFC;border-radius:8px;">已完成仿真验证</div>`}</div>
    <div class="card" style="text-align:center;"><h3 style="text-align:left;">四维核心能力评估</h3>${buildRadarSvg(scores)}</div>
  </div>
  <div class="card"><h3>同步 Python 控制代码</h3><pre>${escapeHtml((data.pythonCode || '# 积木程序已校验通过').split('\n').slice(0, 14).join('\n'))}</pre></div>
  <div class="card" style="margin-top:14px;"><h3>实训评语</h3><p style="margin:0;font-size:13px;line-height:1.6;color:#334155;">${escapeHtml(comment)}</p></div>
  <div class="foot">YQ Arena OS 具身智能教育实训平台 · 本地离线生成</div>
  <script>window.onload=function(){setTimeout(function(){window.print();},180);};</script>
</body></html>`);
  win.document.close();
  return true;
}
