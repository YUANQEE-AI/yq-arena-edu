import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { tGrade, tOutcome } from '@yq-edu/shared';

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
  wb.creator = 'YQ Arena OS 教育版';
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
}

/**
 * TE-18：导出班级成绩 Excel（兼容 Microsoft Office 与 WPS，含自动得分参考声明）
 */
export async function buildGradesXlsx(className: string, rows: GradeExportRow[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'YQ Arena OS 教育版';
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

/** 通用安全 CSV 单元格转义（防逗号/引号/CR/LF 破坏及表格公式注入） */
export function escapeCsvCell(v: unknown): string {
  let s = String(v ?? '');
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !/^-\d+(\.\d+)?$/.test(s) && s !== '-') {
    s = `'${s}`;
  }
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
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
      'YQ Arena OS 教育版诊断包\n本诊断包已自动脱敏，不包含学生姓名、学号、花名册与学生作品程序内容。\n依据：PRD SV-12 / NF-07 / 《个人信息保护法》。\n',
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
    teacher_grade: string | null;
    comment: string;
    rubric_scores?: Array<{ item: string; grade: string }>;
  }>;
  generated_at: string;
}): string {
  const rowsHtml = portfolio.units
    .map(
      (u) => `
    <tr>
      <td><strong>${escapeHtml(u.title)}</strong><div class="sub">${escapeHtml(u.unit_id)} · ${escapeHtml(u.scene_name)}</div></td>
      <td>${escapeHtml(u.best_outcome === 'completed' && u.best_duration_s !== null ? `完成 ${u.best_duration_s} 秒` : u.best_outcome ? tOutcome(u.best_outcome) : '未完成')}</td>
      <td>${Number(u.run_count) || 0} 次</td>
      <td>${Number(u.help_count) || 0} 次</td>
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
  .kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 20px; }
  .kpi { border: 1px solid #d9d6cc; border-radius: 8px; padding: 12px 14px; background: #f8f7f3; }
  .kpi .label { font-size: 12px; color: #616e7c; }
  .kpi .val { font-size: 22px; font-weight: 700; color: #1b222a; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { background: #f1f0ea; text-align: left; padding: 9px 10px; border-bottom: 1.5px solid #cbd2d9; }
  td { padding: 9px 10px; border-bottom: 1px solid #e4e7eb; vertical-align: top; }
  .sub { font-size: 11px; color: #7b8794; margin-top: 2px; }
  .badge { display: inline-block; padding: 2px 10px; border-radius: 999px; background: #eaf0fb; color: #0E3386; font-weight: 600; font-size: 12px; }
  .footer { margin-top: 24px; padding-top: 10px; border-top: 1px solid #e4e7eb; font-size: 11px; color: #7b8794; display: flex; justify-content: space-between; }
  @media print { .no-print { display: none; } body { padding: 0; } }
  .print-btn { margin-bottom: 16px; padding: 8px 18px; background: #0E3386; color: #fff; border: none; border-radius: 6px; cursor: pointer; font-size: 14px; }
</style>
</head>
<body>
  <button class="print-btn no-print" onclick="window.print()">打印 / 另存为 PDF</button>
  <div class="header">
    <div>
      <div class="brand">YQ ARENA OS 教育版 · 科创教室学习档案</div>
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
    <div class="kpi"><div class="label">举手求助</div><div class="val">${Number(portfolio.total_helps) || 0} 次</div></div>
    <div class="kpi"><div class="label">归档学期</div><div class="val" style="font-size:16px;margin-top:8px;">${escapeHtml(portfolio.semester)}</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:24%">单元</th>
        <th style="width:15%">最好结果</th>
        <th style="width:10%">运行</th>
        <th style="width:10%">求助</th>
        <th style="width:11%">教师评价</th>
        <th style="width:30%">教师评语</th>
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
