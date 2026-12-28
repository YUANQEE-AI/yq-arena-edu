import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { tGrade, tOutcome, type WorkSummary } from '@yq-edu/shared';

export interface RosterRowInput {
  rowNumber: number;
  student_no: string;
  name: string;
  class_name?: string;
}

export interface RosterParseResult {
  validRows: RosterRowInput[];
  errors: Array<{ row: number; code: 'E110'; message: string }>;
}

/**
 * TE-03：生成标准 Excel 花名册导入模板（兼容 Office 与 WPS）
 */
export async function buildRosterTemplateXlsx(className: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'YQ Arena 具身智能教育实训平台';
  const ws = wb.addWorksheet('花名册模板');
  ws.columns = [
    { header: '学号（必填且本校唯一）', key: 'student_no', width: 24 },
    { header: '姓名（必填，仅存校内）', key: 'name', width: 22 },
    { header: '班级（可选）', key: 'class_name', width: 20 },
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0E3386' } };
  ws.addRow({ student_no: '20270301', name: '示例同学甲', class_name: className });
  ws.addRow({ student_no: '20270302', name: '示例同学乙', class_name: className });
  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr);
}

/**
 * TE-03：解析 Excel 花名册并逐行校验（学号唯一、缺项提示 E110）
 */
export async function parseRosterXlsx(
  buffer: Buffer,
  existingStudentNos: Set<string>,
): Promise<RosterParseResult> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) {
    return { validRows: [], errors: [{ row: 1, code: 'E110', message: '第 1 行工作表为空' }] };
  }

  const validRows: RosterRowInput[] = [];
  const errors: RosterParseResult['errors'] = [];
  const seenInFile = new Set<string>();

  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return; // 表头
    const rawNo = String(row.getCell(1).text ?? '').trim();
    const rawName = String(row.getCell(2).text ?? '').trim();
    const rawClass = String(row.getCell(3).text ?? '').trim();
    if (!rawNo && !rawName && !rawClass) return; // 空行跳过

    if (!rawNo || !rawName) {
      errors.push({
        row: rowNumber,
        code: 'E110',
        message: `第 ${rowNumber} 行学号重复或缺项（缺少${!rawNo ? '学号' : '姓名'}）`,
      });
      return;
    }
    if (seenInFile.has(rawNo) || existingStudentNos.has(rawNo)) {
      errors.push({
        row: rowNumber,
        code: 'E110',
        message: `第 ${rowNumber} 行学号重复或缺项（学号 ${rawNo} 已存在）`,
      });
      return;
    }
    seenInFile.add(rawNo);
    validRows.push({ rowNumber, student_no: rawNo, name: rawName, class_name: rawClass || undefined });
  });

  return { validRows, errors };
}

export interface GradeExportRow {
  student_no: string;
  name: string;
  class_name: string;
  unit_id: string;
  unit_title: string;
  run_count: number;
  help_count: number;
  best_outcome: string | null;
  best_duration_s: number | null;
  auto_score_ref: number | null;
  teacher_grade: string | null;
  teacher_comment: string;
  latest_work?: Pick<WorkSummary, 'status' | 'auto_submitted' | 'synced_after_end'> | null;
  quiz_result?: string;
}

function workLabel(work: GradeExportRow['latest_work']): string {
  if (!work) return '暂无作品';
  if (work.synced_after_end) return '课后补传';
  if (work.auto_submitted) return '下课自动提交';
  return { submitted: '已提交', editing: '编辑中', returned: '已退回', pending_sync: '待补传' }[work.status];
}

/**
 * TE-18：导出班级成绩 Excel（兼容 Microsoft Office 与 WPS，含自动得分参考声明）
 */
export async function buildGradesXlsx(className: string, rows: GradeExportRow[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'YQ Arena 具身智能教育实训平台';
  const ws = wb.addWorksheet('成绩汇总');
  ws.columns = [
    { header: '学号', key: 'student_no', width: 16 },
    { header: '姓名', key: 'name', width: 14 },
    { header: '班级', key: 'class_name', width: 18 },
    { header: '单元编号', key: 'unit_id', width: 14 },
    { header: '单元名称', key: 'unit_title', width: 22 },
    { header: '运行次数', key: 'run_count', width: 11 },
    { header: '求助次数', key: 'help_count', width: 11 },
    { header: '最好结果', key: 'best_result', width: 16 },
    { header: '自动得分（参考）', key: 'auto_score_ref', width: 17 },
    { header: '教师评价等级', key: 'teacher_grade', width: 15 },
    { header: '教师评语', key: 'teacher_comment', width: 34 },
    { header: '最近作品', key: 'work_status', width: 16 },
    { header: '原理测验 / 徽章', key: 'quiz_result', width: 22 },
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0E3386' } };

  for (const r of rows) {
    ws.addRow({
      student_no: r.student_no,
      name: r.name,
      class_name: r.class_name,
      unit_id: r.unit_id,
      unit_title: r.unit_title,
      run_count: r.run_count,
      help_count: r.help_count,
      best_result:
        r.best_outcome === 'completed' && r.best_duration_s !== null
          ? `完成 ${r.best_duration_s} 秒`
          : r.best_outcome
            ? tOutcome(r.best_outcome)
            : '未完成',
      auto_score_ref: r.auto_score_ref !== null ? r.auto_score_ref : '-',
      teacher_grade: r.teacher_grade ? tGrade(r.teacher_grade) : '待评价',
      teacher_comment: r.teacher_comment,
      work_status: workLabel(r.latest_work),
      quiz_result: r.quiz_result ?? '-',
    });
  }

  ws.addRow({});
  const noteRow = ws.addRow({
    student_no: `说明：本文件导出自校内服务器（${className}），仅限校内教学使用。自动得分仅作参考，评价以教师给出的等级与评语为准。`,
  });
  noteRow.font = { italic: true, color: { argb: 'FF555555' }, size: 10 };

  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr);
}

/** 通用安全 CSV 单元格转义（防逗号/引号/CR/LF 破坏及表格公式注入，含前导换行/空白绕过） */
export function escapeCsvCell(v: unknown): string {
  let s = String(v ?? '');
  const isSafeNegativeOrDash = s === '-' || /^-\d+(\.\d+)?$/.test(s);
  if (!isSafeNegativeOrDash && (/^[\r\n\t]/.test(s) || /^\s*[=+\-@]/.test(s))) {
    s = `'${s}`;
  }
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

/** 生成安全的 Content-Disposition 头（移除 CR/LF/引号/路径符/控制字符，提供 ASCII 回退与 RFC 5987 编码） */
export function buildContentDisposition(rawFilename: string): string {
  const cleaned =
    String(rawFilename ?? '')
      .replace(/[\u0000-\u001F\u007F"\\/\r\n;]/g, '')
      .trim() || 'download';
  let ascii = cleaned.replace(/[^A-Za-z0-9._-]/g, '_');
  if (!ascii || ascii.startsWith('.')) ascii = `file_${ascii}`;
  const rfc5987 = encodeURIComponent(cleaned).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${rfc5987}`;
}

/** 严格校验机房策略包注入的服务器 URL（防 .cmd/.ps1/XML 管理员命令注入） */
export function validateLabPolicyServerUrl(raw: string): { ok: true; url: string } | { ok: false; message: string } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || /[\u0000-\u001F\u007F\s]/.test(trimmed)) {
    return { ok: false, message: '服务器地址无效，禁止包含空白或控制字符' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: '服务器地址不是合法的 http/https URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: '服务器地址仅支持 http:// 或 https:// 协议' };
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { ok: false, message: '服务器地址不允许包含凭据、查询参数或片段' };
  }
  const serialized = parsed.toString().replace(/\/+$/, '');
  if (!/^[a-zA-Z0-9.:/_-]+$/.test(serialized)) {
    return { ok: false, message: '服务器地址包含非法字符（仅允许字母、数字及 .:/_-）' };
  }
  return { ok: true, url: serialized };
}

function sanitizeShellLabel(v: string): string {
  return String(v ?? '')
    .replace(/[\u0000-\u001F\u007F&|<>^%"'!$`]/g, '')
    .trim();
}

function escapeHtml(v: unknown): string {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * TE-18：导出 UTF-8 BOM CSV（Excel / WPS 直接双击无乱码）
 */
export function buildGradesCsv(rows: GradeExportRow[]): Buffer {
  const esc = escapeCsvCell;
  const header = [
    '学号',
    '姓名',
    '班级',
    '单元编号',
    '单元名称',
    '运行次数',
    '求助次数',
    '最好结果',
    '自动得分(参考)',
    '教师评价等级',
    '教师评语',
    '最近作品',
    '原理测验 / 徽章',
  ].join(',');
  const body = rows.map((r) =>
    [
      r.student_no,
      r.name,
      r.class_name,
      r.unit_id,
      r.unit_title,
      r.run_count,
      r.help_count,
      r.best_outcome === 'completed' && r.best_duration_s !== null
        ? `完成 ${r.best_duration_s} 秒`
        : r.best_outcome
          ? tOutcome(r.best_outcome)
          : '未完成',
      r.auto_score_ref ?? '-',
      r.teacher_grade ? tGrade(r.teacher_grade) : '待评价',
      r.teacher_comment,
      workLabel(r.latest_work),
      r.quiz_result ?? '-',
    ]
      .map(esc)
      .join(','),
  );
  return Buffer.from('\uFEFF' + [header, ...body].join('\r\n'), 'utf8');
}

/**
 * SV-12 / NF-07：一键导出脱敏诊断包（.zip）
 * 严格清除所有学生姓名、学号与学生作品内容，并在打包前执行反向检索断言。
 */
export async function buildDiagnosticZip(params: {
  serverInfo: Record<string, unknown>;
  licenseSummary: Record<string, unknown> | null;
  metricsSummary: Record<string, unknown>;
  auditLogs: Array<Record<string, unknown>>;
  seatStatuses: Array<{ seat_no: number; mac_address: string | null; client_version: string | null }>;
  forbiddenStrings: string[];
}): Promise<Buffer> {
  // 按长度降序排列敏感词，避免短前缀（如"张明"）部分替换后泄露长姓名尾字（"张明远" -> "[REDACTED]远"）
  const sortedForbidden = [...new Set(params.forbiddenStrings.filter((s) => typeof s === 'string' && s.length >= 2))].sort(
    (a, b) => b.length - a.length,
  );

  const redactStr = (text: string): string => {
    let out = text;
    for (const bad of sortedForbidden) {
      out = out.replaceAll(bad, '[REDACTED]');
    }
    return out;
  };

  // 在 JSON.stringify 之前仅对字符串值递归脱敏，绝不破坏未加引号的 JSON 数值（如 student_seats: 20）
  const redactValue = (val: unknown): unknown => {
    if (typeof val === 'string') return redactStr(val);
    if (Array.isArray(val)) return val.map(redactValue);
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        out[k] = redactValue(v);
      }
      return out;
    }
    return val;
  };

  const toSafeJson = (val: unknown): string => {
    const redacted = redactValue(val);
    const json = JSON.stringify(redacted, null, 2);
    // 反向检索断言：确保脱敏后所有字符串字面量不再残留非纯短数字的学生敏感词
    for (const bad of sortedForbidden) {
      if (bad.length >= 2 && !/^\d{1,3}$/.test(bad) && json.includes(bad)) {
        throw new Error('NF-07 诊断包脱敏断言未通过');
      }
    }
    return json;
  };

  const zip = new JSZip();
  const files: Record<string, string> = {
    'server_info.json': toSafeJson(params.serverInfo),
    'license_summary.json': toSafeJson(params.licenseSummary),
    'metrics_anonymized.json': toSafeJson(params.metricsSummary),
    'seat_registry.json': toSafeJson(params.seatStatuses),
    'audit_logs_redacted.json': toSafeJson(params.auditLogs),
    'PRIVACY_STATEMENT.txt':
      'YQ Arena 具身智能教育实训平台排障诊断包\n本诊断包已自动隐去所有学生姓名、学号、花名册与作品程序内容。\n',
  };

  for (const [name, content] of Object.entries(files)) {
    zip.file(name, content);
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/**
 * TE-16 / TE-18：生成可打印一页式学生学习档案 HTML（支持直接打印/另存 PDF，完美显示中文字体）
 */
export function buildPortfolioPrintableHtml(portfolio: {
  school_name: string;
  student_no: string;
  name: string;
  class_name: string;
  semester: string;
  completed_units: number;
  earned_badges_count?: number;
  earned_badges?: Array<{ unit_id: string; unit_title: string; badge_name: string; earned_at: string }>;
  total_runs: number;
  total_helps: number;
  units: Array<{
    unit_id: string;
    title: string;
    scene_name: string;
    run_count: number;
    help_count: number;
    best_outcome: string | null;
    best_duration_s: number | null;
    auto_score_ref: number | null;
    quiz_passed?: boolean;
    latest_work?: WorkSummary | null;
    quiz_correct?: number;
    quiz_total?: number;
    badge_name?: string | null;
    teacher_grade: string | null;
    comment: string;
    rubric_scores?: Array<{ item: string; grade: string }>;
  }>;
  generated_at: string;
}): string {
  const badgesList = portfolio.earned_badges ?? [];
  const rowsHtml = portfolio.units
    .map(
      (u) => `
    <tr>
      <td><strong>${escapeHtml(u.title)}</strong><div class="sub">${escapeHtml(u.unit_id)} · ${escapeHtml(u.scene_name)}</div><div class="sub">最近作品 · ${workLabel(u.latest_work)}</div></td>
      <td>${escapeHtml(u.best_outcome === 'completed' && u.best_duration_s !== null ? `完成 ${u.best_duration_s} 秒` : u.best_outcome ? tOutcome(u.best_outcome) : '未完成')}</td>
      <td>${Number(u.run_count) || 0} 次</td>
      <td>${u.quiz_passed && u.badge_name ? `<span class="badge-ok">✓ ${escapeHtml(u.badge_name)}</span>` : u.quiz_total ? `${Number(u.quiz_correct) || 0}/${Number(u.quiz_total)} 题` : '—'}</td>
      <td><span class="badge">${escapeHtml(u.teacher_grade ? tGrade(u.teacher_grade) : '待评价')}</span></td>
      <td>${u.comment ? escapeHtml(u.comment) : '—'}</td>
    </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>学习档案 - ${escapeHtml(portfolio.name)}（${escapeHtml(portfolio.student_no)}）</title>
<style>
  @page { size: A4 portrait; margin: 16mm; }
  body { font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; color: #1f2933; margin: 0; padding: 24px; background: #fff; }
  .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0E3386; padding-bottom: 12px; margin-bottom: 18px; }
  .brand { font-size: 13px; color: #0E3386; font-weight: 700; letter-spacing: 0.5px; }
  h1 { margin: 4px 0 0; font-size: 24px; color: #1b222a; }
  .meta { text-align: right; font-size: 13px; color: #52606d; }
  .kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 16px; }
  .kpi { border: 1px solid #d9d6cc; border-radius: 8px; padding: 12px 14px; background: #f8f7f3; }
  .kpi .label { font-size: 12px; color: #616e7c; }
  .kpi .val { font-size: 22px; font-weight: 700; color: #1b222a; margin-top: 4px; }
  .badges-box { margin-bottom: 16px; padding: 10px 14px; border: 1px solid #b6dfc7; border-radius: 8px; background: #f3faf6; font-size: 12px; color: #1d5c3b; }
  .badge-chip { display: inline-block; margin: 4px 6px 0 0; padding: 2px 10px; border-radius: 999px; background: #236b46; color: #fff; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { background: #f1f0ea; text-align: left; padding: 9px 10px; border-bottom: 1.5px solid #cbd2d9; }
  td { padding: 9px 10px; border-bottom: 1px solid #e4e7eb; vertical-align: top; }
  .sub { font-size: 11px; color: #7b8794; margin-top: 2px; }
  .badge { display: inline-block; padding: 2px 10px; border-radius: 999px; background: #eaf0fb; color: #0E3386; font-weight: 600; font-size: 12px; }
  .badge-ok { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #e9f5ee; color: #1d5c3b; font-weight: 600; font-size: 11px; }
  .footer { margin-top: 24px; padding-top: 10px; border-top: 1px solid #e4e7eb; font-size: 11px; color: #7b8794; display: flex; justify-content: space-between; }
  @media print { .no-print { display: none; } body { padding: 0; } }
  .print-btn { margin-bottom: 16px; padding: 8px 18px; background: #0E3386; color: #fff; border: none; border-radius: 6px; cursor: pointer; font-size: 14px; }
</style>
</head>
<body>
  <button class="print-btn no-print" onclick="window.print()">打印 / 另存为 PDF</button>
  <div class="header">
    <div>
      <div class="brand">YQ Arena 具身智能教育实训平台 · 学习档案</div>
      <h1>${escapeHtml(portfolio.name)} · 学号 ${escapeHtml(portfolio.student_no)}</h1>
    </div>
    <div class="meta">
      <div>${escapeHtml(portfolio.school_name)}</div>
      <div>${escapeHtml(portfolio.class_name)} · ${escapeHtml(portfolio.semester)}</div>
    </div>
  </div>
  <div class="kpi-row">
    <div class="kpi"><div class="label">完成单元</div><div class="val">${Number(portfolio.completed_units) || 0} 个</div></div>
    <div class="kpi"><div class="label">累计运行</div><div class="val">${Number(portfolio.total_runs) || 0} 次</div></div>
    <div class="kpi"><div class="label">获得原理徽章</div><div class="val">${badgesList.length} 枚</div></div>
    <div class="kpi"><div class="label">举手求助</div><div class="val">${Number(portfolio.total_helps) || 0} 次</div></div>
  </div>
  ${badgesList.length > 0 ? `<div class="badges-box"><strong>已点亮具身智能徽章：</strong><div>${badgesList.map((b) => `<span class="badge-chip">${escapeHtml(b.badge_name)}（${escapeHtml(b.unit_title)}）</span>`).join('')}</div></div>` : ''}
  <table>
    <thead>
      <tr>
        <th style="width:23%">单元</th>
        <th style="width:14%">最好结果</th>
        <th style="width:9%">运行</th>
        <th style="width:15%">原理测验 / 徽章</th>
        <th style="width:11%">教师评价</th>
        <th style="width:28%">教师评语</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml || '<tr><td colspan="6" style="text-align:center;color:#7b8794;padding:24px;">本学期暂无运行记录</td></tr>'}
    </tbody>
  </table>
  <div class="footer">
    <span>说明：本档案由校内预装服务器生成，仅限校内使用。评价结论以教师依据量规给出的等级与评语为准。</span>
    <span>生成时间：${escapeHtml(portfolio.generated_at)}</span>
  </div>
</body>
</html>`;
}

/**
 * PRD V2.0 3.2：导出《研学/课后点数核销明细与对账单（CSV）》
 */
export function buildMeterStatementCsv(
  entries: Array<{
    id: number;
    created_at: string;
    entry_type: string;
    billing_mode: string | null;
    delta_points: number;
    balance_after: number;
    class_id: string | null;
    seat_no: number | null;
    student_key: string | null;
    voucher_id: string | null;
    detail: string;
  }>,
): Buffer {
  const typeLabel = (t: string) =>
    t === 'recharge'
      ? '离线点卡充值'
      : t === 'study_tour_deduct'
        ? '研学体验核销(1点=1人次)'
        : t === 'study_tour_grace_refund'
          ? '10分钟内退座退回'
          : '公办430课后核销(1点=4课时)';
  const header = ['序号', '时间', '类型', '口径', '点数变动', '结余点数', '批次/班级', '座位号', '学员/点卡编号', '说明'].join(',');
  const rows = entries.map((e) =>
    [
      e.id,
      e.created_at.replace('T', ' ').slice(0, 19),
      typeLabel(e.entry_type),
      e.billing_mode === 'afterschool_430' ? '430课后社团' : e.billing_mode === 'study_tour' ? '研学体验' : '-',
      e.delta_points > 0 ? `+${e.delta_points}` : String(e.delta_points),
      e.balance_after,
      e.class_id ?? '-',
      e.seat_no ? `${String(e.seat_no).padStart(2, '0')} 号` : '-',
      e.voucher_id ?? e.student_key ?? '-',
      e.detail,
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return Buffer.from('\uFEFF' + [header, ...rows].join('\r\n'), 'utf8');
}

/**
 * PRD V2.0 3.2：导出可打印《研学/课后点数核销明细与对账单（PDF/HTML）》
 */
export function buildMeterStatementPrintableHtml(params: {
  school_name: string;
  venue_name: string;
  server_serial: string;
  balance: number;
  total_recharged: number;
  total_consumed: number;
  entries: Array<{
    id: number;
    created_at: string;
    entry_type: string;
    billing_mode: string | null;
    delta_points: number;
    balance_after: number;
    detail: string;
  }>;
  generated_at: string;
}): string {
  const rowsHtml = params.entries
    .map(
      (e) => `
    <tr>
      <td>#${e.id}</td>
      <td>${escapeHtml(e.created_at.replace('T', ' ').slice(0, 19))}</td>
      <td>${escapeHtml(e.billing_mode === 'afterschool_430' ? '公办 430 社团' : e.billing_mode === 'study_tour' ? '研学体验' : '充值')}</td>
      <td style="font-weight:700;color:${e.delta_points >= 0 ? '#1D5C3B' : '#B91C1C'}">${e.delta_points >= 0 ? `+${e.delta_points}` : e.delta_points}</td>
      <td>${e.balance_after}</td>
      <td>${escapeHtml(e.detail)}</td>
    </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>研学与课后点数核销明细对账单 - ${escapeHtml(params.school_name)}</title>
<style>
  @page { size: A4 portrait; margin: 16mm; }
  body { font-family: "PingFang SC", "Microsoft YaHei", sans-serif; color: #0F172A; margin: 0; padding: 24px; }
  .head { display:flex; justify-content:space-between; align-items:flex-end; border-bottom:2px solid #0E3386; padding-bottom:12px; margin-bottom:16px; }
  .brand { font-size:12px; font-weight:700; color:#0E3386; }
  h1 { margin:4px 0 0; font-size:22px; }
  .kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; margin-bottom:16px; }
  .kpi { border:1px solid #E2E8F0; border-radius:8px; padding:10px 12px; background:#F8FAFC; }
  .kpi .l { font-size:11px; color:#64748B; }
  .kpi .v { font-size:20px; font-weight:800; margin-top:4px; }
  table { width:100%; border-collapse:collapse; font-size:12px; }
  th { background:#EFF3F8; text-align:left; padding:8px; border-bottom:1.5px solid #CBD5E1; }
  td { padding:7px 8px; border-bottom:1px solid #E2E8F0; }
  .note { margin-top:16px; padding:10px 12px; background:#FFF3EC; border:1px solid #F4C4AC; border-radius:8px; font-size:12px; color:#9A3412; }
  .print-btn { margin-bottom:14px; padding:8px 16px; background:#0E3386; color:#fff; border:none; border-radius:6px; cursor:pointer; font-weight:700; }
  @media print { .no-print { display:none; } body { padding:0; } }
</style>
</head>
<body>
  <button class="print-btn no-print" onclick="window.print()">打印 / 另存为 PDF 对账单</button>
  <div class="head">
    <div>
      <div class="brand">YQ Arena 具身智能教育实训平台 · 商业计次对账凭证</div>
      <h1>研学 / 430 课后点数核销明细与对账单</h1>
    </div>
    <div style="text-align:right;font-size:12px;color:#475569;">
      <div>${escapeHtml(params.school_name)} · ${escapeHtml(params.venue_name)}</div>
      <div>设备序列号：${escapeHtml(params.server_serial)}</div>
    </div>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="l">累计充值点数</div><div class="v">${params.total_recharged} 点</div></div>
    <div class="kpi"><div class="l">累计净核销点数</div><div class="v">${params.total_consumed} 点</div></div>
    <div class="kpi"><div class="l">当前剩余点数</div><div class="v" style="color:#0E3386">${params.balance} 点</div></div>
    <div class="kpi"><div class="l">代理/机构透明分成参考</div><div class="v" style="font-size:14px;margin-top:8px;">80% / 20% 按核销结算</div></div>
  </div>
  <table>
    <thead><tr><th>流水号</th><th>时间</th><th>核销口径</th><th>点数变动</th><th>结余</th><th>核销说明</th></tr></thead>
    <tbody>${rowsHtml || '<tr><td colspan="6" style="text-align:center;color:#64748B;padding:20px;">暂无核销流水</td></tr>'}</tbody>
  </table>
  <div class="note">
    对账说明：本账单由校内预装服务器硬件绑定加密账本自动生成，防重放点卡均已校验唯一编号。研学体验按 1 点 = 1 人·次（10 分钟内误入退座自动退回），公办 430 课后社团按 1 点 = 1 生·4 课时核销。生成时间：${escapeHtml(params.generated_at)}
  </div>
</body>
</html>`;
}

/**
 * PRD V2.0 3.2：批量生成可打印《具身智能实践结业证书（PDF/HTML）》
 */
export function buildCertificatesPrintableHtml(params: {
  school_name: string;
  class_name: string;
  unit_titles: string[];
  issued_date: string;
  recipients: Array<{ display_name: string; student_no: string; completed_count: number; best_duration_s: number | null }>;
}): string {
  const cards = params.recipients
    .map(
      (r, idx) => `
    <section class="cert">
      <div class="inner">
        <div class="top-tag">YQ Arena 具身智能教育实训平台 · 实践结业凭证</div>
        <h1>具身智能实践结业证书</h1>
        <p class="lead">兹证明 <span class="name">${escapeHtml(r.display_name)}</span>（编号：${escapeHtml(r.student_no)}）</p>
        <p class="body">
          积极参与 <strong>${escapeHtml(params.school_name)}</strong>「${escapeHtml(params.class_name)}」具身智能机器人实训实践，
          完成 ${escapeHtml(params.unit_titles.join('、') || '机器人自主巡检与控制')} 等实训挑战（成功达标 ${r.completed_count} 次${r.best_duration_s ? `，最快纪录 ${r.best_duration_s} 秒` : ''}），特发此证，以资鼓励。
        </p>
        <div class="foot">
          <div>
            <div>证书编号：YQ-CERT-${escapeHtml(params.issued_date.replaceAll('-', ''))}-${String(idx + 1).padStart(3, '0')}</div>
            <div>颁发日期：${escapeHtml(params.issued_date)}</div>
          </div>
          <div class="seal">
            <strong>${escapeHtml(params.school_name)}</strong>
            <div>技术支持：珠海元企科技有限公司</div>
          </div>
        </div>
      </div>
    </section>`,
    )
    .join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>具身智能实践结业证书 - ${escapeHtml(params.class_name)}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body { font-family: "PingFang SC", "Microsoft YaHei", serif; margin: 0; padding: 16px; background: #F1F5F9; color: #0F172A; }
  .cert { background: #fff; border: 10px double #0E3386; border-radius: 12px; padding: 28px 36px; margin: 0 auto 24px; max-width: 980px; page-break-after: always; box-sizing: border-box; }
  .cert:last-child { page-break-after: auto; }
  .inner { border: 2px solid #EA5B18; border-radius: 8px; padding: 36px 44px; text-align: center; }
  .top-tag { font-size: 13px; letter-spacing: 2px; color: #0E3386; font-weight: 700; }
  h1 { font-size: 38px; letter-spacing: 6px; margin: 18px 0 24px; color: #0F172A; }
  .lead { font-size: 20px; margin: 12px 0; }
  .name { font-size: 28px; font-weight: 900; color: #EA5B18; border-bottom: 2px solid #EA5B18; padding: 0 12px; }
  .body { font-size: 16px; line-height: 1.9; text-align: left; max-width: 760px; margin: 22px auto 36px; color: #334155; }
  .foot { display: flex; justify-content: space-between; align-items: flex-end; text-align: left; font-size: 13px; color: #475569; border-top: 1px solid #E2E8F0; padding-top: 16px; }
  .seal { text-align: right; }
  .print-btn { display:block; margin: 0 auto 16px; padding: 10px 22px; background: #0E3386; color: #fff; border: none; border-radius: 8px; cursor: pointer; font-weight: 700; font-size: 14px; }
  @media print { .no-print { display: none; } body { background: #fff; padding: 0; } .cert { margin: 0; } }
</style>
</head>
<body>
  <button class="print-btn no-print" onclick="window.print()">批量打印 / 另存为 PDF 证书（共 ${params.recipients.length} 份）</button>
  ${cards || '<div style="text-align:center;padding:60px;">暂无符合结业条件的学生记录</div>'}
</body>
</html>`;
}

/**
 * PRD V2.0 TE-21：导出《校本人工智能课程教学大纲（兼容 Word / 打印 PDF）》
 */
export function buildSemesterSyllabusHtml(params: {
  school_name: string;
  class_name: string;
  template_title: string;
  grade_band: string;
  policy_alignment: string;
  lessons: Array<{
    lesson_no: number;
    title: string;
    unit_id: string;
    unit_title: string;
    duration_min: number;
    curriculum_standards: string[];
    gd_2plus1_grade: string;
    competition_tags: string[];
    objectives: string[];
    enable_python_view: boolean;
  }>;
  generated_at: string;
}): string {
  const rows = params.lessons
    .map(
      (l) => `
    <tr>
      <td style="text-align:center;font-weight:700;">第 ${l.lesson_no} 课时</td>
      <td><strong>${escapeHtml(l.title)}</strong><div class="sub">${escapeHtml(l.unit_id)} · ${l.duration_min} 分钟${l.enable_python_view ? ' · 开启 Python 代码对照' : ''}</div></td>
      <td>${escapeHtml(l.gd_2plus1_grade)}<div class="sub">${escapeHtml(l.curriculum_standards.join('；'))}</div></td>
      <td>${escapeHtml(l.objectives.join('；'))}</td>
      <td>${escapeHtml(l.competition_tags.slice(0, 2).join('；'))}</td>
    </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>校本人工智能课程教学大纲 - ${escapeHtml(params.school_name)}</title>
<style>
  @page { size: A4 landscape; margin: 14mm; }
  body { font-family: "PingFang SC", "Microsoft YaHei", sans-serif; color: #0F172A; margin: 0; padding: 24px; }
  .head { border-bottom: 2px solid #0E3386; padding-bottom: 12px; margin-bottom: 16px; }
  .brand { font-size: 12px; color: #0E3386; font-weight: 700; }
  h1 { margin: 6px 0; font-size: 24px; }
  .meta { font-size: 13px; color: #475569; line-height: 1.6; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 12px; }
  th { background: #EFF3F8; padding: 8px; text-align: left; border: 1px solid #CBD5E1; }
  td { padding: 8px; border: 1px solid #E2E8F0; vertical-align: top; }
  .sub { font-size: 11px; color: #64748B; margin-top: 3px; }
  .print-btn { margin-bottom: 12px; padding: 8px 18px; background: #0E3386; color: #fff; border: none; border-radius: 6px; cursor: pointer; font-weight: 700; }
  @media print { .no-print { display: none; } body { padding: 0; } }
</style>
</head>
<body>
  <button class="print-btn no-print" onclick="window.print()">打印 / 另存为 PDF 教学大纲（可用于教育局备案）</button>
  <div class="head">
    <div class="brand">YQ Arena 具身智能教育实训平台 · 校本人工智能课程备案大纲</div>
    <h1>${escapeHtml(params.school_name)} · ${escapeHtml(params.template_title)}</h1>
    <div class="meta">
      <div>适用班级与学段：${escapeHtml(params.class_name)}（${escapeHtml(params.grade_band)}）</div>
      <div>政策与课标对标：${escapeHtml(params.policy_alignment)}</div>
      <div>实训底座：校内离线预装服务器 + 纯浏览器 WebGL 3D 具身仿真（支持 45 席整班 1 人 1 机）</div>
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:9%">课时</th>
        <th style="width:22%">课题与实训单元</th>
        <th style="width:27%">新课标与广东“2+1”方案对标</th>
        <th style="width:22%">核心学习目标</th>
        <th style="width:20%">白名单赛事能力衔接</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <p style="margin-top:14px;font-size:11px;color:#64748B;">生成时间：${escapeHtml(params.generated_at)} · 技术支持：珠海元企科技有限公司</p>
</body>
</html>`;
}

/**
 * 打包 Windows 机房系统级策略与还原卡母盘部署工具包（ZIP，动态注入本校服务器地址）
 */
export async function buildLabPolicyKitZip(params: {
  serverUrl: string;
  schoolName: string;
  venueName: string;
  files: Record<string, string>;
}): Promise<Buffer> {
  const urlCheck = validateLabPolicyServerUrl(params.serverUrl);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.message);
  }
  const zip = new JSZip();
  const safeUrl = urlCheck.url;
  const safeSchool = sanitizeShellLabel(params.schoolName) || 'YQ Arena School';
  const safeVenue = sanitizeShellLabel(params.venueName) || 'Lab';

  for (const [name, content] of Object.entries(params.files)) {
    const isXml = name.toLowerCase().endsWith('.xml');
    const urlVal = isXml ? escapeHtml(safeUrl) : safeUrl;
    const schoolVal = isXml ? escapeHtml(safeSchool) : safeSchool;
    const venueVal = isXml ? escapeHtml(safeVenue) : safeVenue;
    zip.file(
      name,
      content
        .replaceAll('__YQ_SERVER_URL__', urlVal)
        .replaceAll('__YQ_SCHOOL_NAME__', schoolVal)
        .replaceAll('__YQ_VENUE_NAME__', venueVal),
    );
  }

  const quickApplyCmd = [
    '@echo off',
    'chcp 65001 >nul',
    'echo ============================================================',
    `echo  YQ Arena 机房系统级策略部署（${safeSchool} · ${safeVenue}）`,
    `echo  校内服务器地址：${safeUrl}`,
    'echo  提示：多账户机房请传参 -TargetUser Student（如本机仅单账户直接回车）',
    'echo ============================================================',
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0apply-lab-policy.ps1" -ServerUrl "${safeUrl}" -LockTaskManager -DisableWinKeys -InstallWatchdogService %*`,
    'pause',
    '',
  ].join('\r\n');

  const quickRevertCmd = [
    '@echo off',
    'chcp 65001 >nul',
    'echo 正在一键还原 Windows 机房策略（恢复任务管理器、Win 键与常规桌面）...',
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0revert-lab-policy.ps1" %*',
    'pause',
    '',
  ].join('\r\n');

  const quickVerifyCmd = [
    '@echo off',
    'chcp 65001 >nul',
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0verify-lab-policy.ps1" -ServerUrl "${safeUrl}" %*`,
    'pause',
    '',
  ].join('\r\n');

  zip.file('1-管理员右键运行-启用系统策略.cmd', quickApplyCmd);
  zip.file('2-管理员右键运行-检验机房状态.cmd', quickVerifyCmd);
  zip.file('3-管理员右键运行-一键还原策略.cmd', quickRevertCmd);

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
