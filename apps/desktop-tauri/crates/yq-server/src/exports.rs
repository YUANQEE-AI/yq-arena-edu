use crate::catalog::{t_grade, t_outcome};
use calamine::{open_workbook_auto_from_rs, Data, Reader};
use regex::Regex;
use rust_xlsxwriter::{Color, Format, Workbook};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{self, Cursor, Read, Write};
use std::sync::OnceLock;
use url::Url;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MAX_ROSTER_XLSX_UNCOMPRESSED_BYTES: u64 = 20 * 1024 * 1024;
const MAX_ROSTER_XLSX_ZIP_ENTRIES: usize = 256;
const MAX_ROSTER_XLSX_ROWS: usize = 5000;

#[derive(Debug, Clone)]
pub struct GradeExportRow {
    pub student_no: String,
    pub name: String,
    pub class_name: String,
    pub unit_id: String,
    pub unit_title: String,
    pub run_count: i64,
    pub help_count: i64,
    pub best_outcome: Option<String>,
    pub best_duration_s: Option<f64>,
    pub auto_score_ref: Option<f64>,
    pub teacher_grade: Option<String>,
    pub teacher_comment: String,
    pub work_status: String,
    pub quiz_result: String,
}

#[derive(Debug, Clone)]
pub struct RosterRow {
    pub student_no: String,
    pub name: String,
}

pub fn escape_csv_cell(v: &str) -> String {
    let mut s = v.to_string();
    let first = s.chars().next();
    let first_non_ws = s
        .trim_start_matches(|c: char| c.is_whitespace() || c == '\u{FEFF}')
        .chars()
        .next();
    let starts_ctrl_or_danger = matches!(first, Some('=' | '+' | '-' | '@' | '\t' | '\r' | '\n'));
    let trimmed_danger = matches!(first_non_ws, Some('=' | '+' | '-' | '@'));
    let is_plain_negative_num = s == "-"
        || (s.starts_with('-')
            && !s.contains('\n')
            && !s.contains('\r')
            && s[1..].parse::<f64>().is_ok_and(|n| n.is_finite()));
    if (starts_ctrl_or_danger || trimmed_danger) && !is_plain_negative_num {
        s.insert(0, '\'');
    }
    if s.contains(',') || s.contains('"') || s.contains('\n') || s.contains('\r') {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

pub fn validate_lab_server_url(raw: &str) -> Result<String, String> {
    static ASCII_URL_RE: OnceLock<Regex> = OnceLock::new();
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("服务器地址不能为空".to_string());
    }
    let re = ASCII_URL_RE.get_or_init(|| Regex::new(r"^[a-zA-Z0-9.:/_-]+$").unwrap());
    if !re.is_match(trimmed) {
        return Err("服务器地址包含不允许的字符（仅允许字母、数字及 . : / _ -）".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "服务器地址格式无效".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("服务器地址仅支持 http:// 或 https://".to_string());
    }
    if !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || parsed.host_str().is_none_or(|h| h.is_empty())
    {
        return Err("服务器地址不允许包含凭据、查询参数或非法主机名".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn sanitize_shell_display_text(raw: &str) -> String {
    raw.chars()
        .filter(|c| {
            !c.is_control()
                && !matches!(
                    c,
                    '&' | '|' | '<' | '>' | '^' | '%' | '!' | '"' | '\'' | '`' | '$' | ';' | '(' | ')' | '{' | '}' | '[' | ']'
                )
        })
        .collect::<String>()
        .trim()
        .chars()
        .take(80)
        .collect()
}

pub fn escape_html(v: &str) -> String {
    v.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

pub fn build_roster_template_xlsx(class_name: &str) -> Result<Vec<u8>, String> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    let _ = ws.set_name("花名册模板");
    let hdr_fmt = Format::new()
        .set_bold()
        .set_font_color(Color::White)
        .set_background_color(Color::RGB(0x0E3386));
    let _ = ws.set_column_width(0, 24);
    let _ = ws.set_column_width(1, 22);
    let _ = ws.set_column_width(2, 20);
    let _ = ws.write_string_with_format(0, 0, "学号（必填且本校唯一）", &hdr_fmt);
    let _ = ws.write_string_with_format(0, 1, "姓名（必填，仅存校内）", &hdr_fmt);
    let _ = ws.write_string_with_format(0, 2, "班级（可选）", &hdr_fmt);
    let _ = ws.write_string(1, 0, "20270301");
    let _ = ws.write_string(1, 1, "示例同学甲");
    let _ = ws.write_string(1, 2, class_name);
    let _ = ws.write_string(2, 0, "20270302");
    let _ = ws.write_string(2, 1, "示例同学乙");
    let _ = ws.write_string(2, 2, class_name);
    wb.save_to_buffer().map_err(|e| e.to_string())
}

pub fn parse_roster_xlsx(
    bytes: &[u8],
    existing: &HashSet<String>,
) -> Result<(Vec<RosterRow>, Vec<Value>), String> {
    // ZIP-bomb protection: inspect ZIP archive and cap total decompressed size (20 MB) before calamine parses it
    if bytes.len() >= 4 && &bytes[..4] == b"PK\x03\x04" {
        let mut archive = ZipArchive::new(Cursor::new(bytes))
            .map_err(|e| format!("无法读取 Excel 压缩包：{e}"))?;
        if archive.len() > MAX_ROSTER_XLSX_ZIP_ENTRIES {
            return Err("Excel 压缩包内文件数量超过安全上限".to_string());
        }
        let mut total_uncompressed: u64 = 0;
        for i in 0..archive.len() {
            let entry = archive
                .by_index(i)
                .map_err(|e| format!("读取 Excel 条目失败：{e}"))?;
            if entry.size() > MAX_ROSTER_XLSX_UNCOMPRESSED_BYTES {
                return Err("Excel 解压体积超过 20MB 安全上限".to_string());
            }
            let remaining = MAX_ROSTER_XLSX_UNCOMPRESSED_BYTES.saturating_sub(total_uncompressed);
            let mut limited = entry.take(remaining.saturating_add(1));
            let actual = io::copy(&mut limited, &mut io::sink())
                .map_err(|e| format!("校验 Excel 解压体积失败：{e}"))?;
            total_uncompressed = total_uncompressed.saturating_add(actual);
            if total_uncompressed > MAX_ROSTER_XLSX_UNCOMPRESSED_BYTES {
                return Err("Excel 解压体积超过 20MB 安全上限".to_string());
            }
        }
    }

    let cursor = Cursor::new(bytes);
    let mut workbook = open_workbook_auto_from_rs(cursor).map_err(|e| e.to_string())?;
    let Some(sheet_name) = workbook.sheet_names().first().cloned() else {
        return Ok((
            vec![],
            vec![json!({ "row": 1, "code": "E110", "message": "第 1 行工作表为空" })],
        ));
    };
    let range = workbook.worksheet_range(&sheet_name).map_err(|e| e.to_string())?;
    if range.height() > MAX_ROSTER_XLSX_ROWS + 1 {
        return Err(format!("花名册行数超过上限（最多 {MAX_ROSTER_XLSX_ROWS} 行）"));
    }
    let cell_text = |d: Option<&Data>| -> String {
        match d {
            Some(Data::String(s)) => s.trim().to_string(),
            Some(Data::Int(i)) => i.to_string(),
            Some(Data::Float(f)) => {
                if f.fract() == 0.0 {
                    format!("{}", *f as i64)
                } else {
                    f.to_string()
                }
            }
            Some(Data::Bool(b)) => b.to_string(),
            _ => String::new(),
        }
    };

    let mut valid = Vec::new();
    let mut errors = Vec::new();
    let mut seen = HashSet::new();

    for (idx, row) in range.rows().enumerate() {
        if idx == 0 {
            continue;
        }
        if idx > MAX_ROSTER_XLSX_ROWS {
            return Err(format!("花名册行数超过上限（最多 {MAX_ROSTER_XLSX_ROWS} 行）"));
        }
        let rn = idx + 1;
        let no = cell_text(row.first());
        let name = cell_text(row.get(1));
        let cls = cell_text(row.get(2));
        if no.is_empty() && name.is_empty() && cls.is_empty() {
            continue;
        }
        if no.is_empty() || name.is_empty() {
            let missing = if no.is_empty() { "学号" } else { "姓名" };
            errors.push(json!({
                "row": rn,
                "code": "E110",
                "message": format!("第 {rn} 行学号重复或缺项（缺少{missing}）")
            }));
            continue;
        }
        if seen.contains(&no) || existing.contains(&no) {
            errors.push(json!({
                "row": rn,
                "code": "E110",
                "message": format!("第 {rn} 行学号重复或缺项（学号 {no} 已存在）")
            }));
            continue;
        }
        seen.insert(no.clone());
        valid.push(RosterRow {
            student_no: no,
            name,
        });
    }
    Ok((valid, errors))
}

pub fn work_label(work: &Value) -> &'static str {
    match work["status"].as_str() {
        Some("submitted") if work["synced_after_end"] == true => "课后补传",
        Some("submitted") if work["auto_submitted"] == true => "下课自动提交",
        Some("submitted") => "已提交",
        Some("returned") => "已退回",
        Some("editing") => "编辑中",
        Some("pending_sync") => "待补传",
        _ => "暂无作品",
    }
}

pub fn quiz_label(unit: &Value) -> String {
    if let Some(badge) = unit["badge_name"].as_str() {
        return badge.to_owned();
    }
    match unit["quiz_total"].as_i64() {
        Some(total) if total > 0 => format!("{}/{} 题", unit["quiz_correct"].as_i64().unwrap_or_default(), total),
        _ => "-".to_string(),
    }
}

pub fn build_grades_xlsx(class_name: &str, rows: &[GradeExportRow]) -> Result<Vec<u8>, String> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    let _ = ws.set_name("成绩汇总");
    let hdr_fmt = Format::new()
        .set_bold()
        .set_font_color(Color::White)
        .set_background_color(Color::RGB(0x0E3386));
    let headers = [
        ("学号", 16.0),
        ("姓名", 14.0),
        ("班级", 18.0),
        ("单元编号", 14.0),
        ("单元名称", 22.0),
        ("运行次数", 11.0),
        ("求助次数", 11.0),
        ("最好结果", 16.0),
        ("自动得分（参考）", 17.0),
        ("教师评价等级", 15.0),
        ("教师评语", 34.0),
        ("最近作品", 16.0),
        ("原理测验 / 徽章", 22.0),
    ];
    for (col, (title, width)) in headers.iter().enumerate() {
        let _ = ws.set_column_width(col as u16, *width);
        let _ = ws.write_string_with_format(0, col as u16, *title, &hdr_fmt);
    }
    for (i, r) in rows.iter().enumerate() {
        let row = (i + 1) as u32;
        let best = match (r.best_outcome.as_deref(), r.best_duration_s) {
            (Some("completed"), Some(d)) => format!("完成 {d} 秒"),
            (Some(o), _) => t_outcome(o).to_string(),
            _ => "未完成".to_string(),
        };
        let grade = r
            .teacher_grade
            .as_deref()
            .map(|g| t_grade(g).to_string())
            .unwrap_or_else(|| "待评价".to_string());
        let _ = ws.write_string(row, 0, &r.student_no);
        let _ = ws.write_string(row, 1, &r.name);
        let _ = ws.write_string(row, 2, &r.class_name);
        let _ = ws.write_string(row, 3, &r.unit_id);
        let _ = ws.write_string(row, 4, &r.unit_title);
        let _ = ws.write_number(row, 5, r.run_count as f64);
        let _ = ws.write_number(row, 6, r.help_count as f64);
        let _ = ws.write_string(row, 7, &best);
        match r.auto_score_ref {
            Some(sc) => { let _ = ws.write_number(row, 8, sc); }
            None => { let _ = ws.write_string(row, 8, "-"); }
        }
        let _ = ws.write_string(row, 9, &grade);
        let _ = ws.write_string(row, 10, &r.teacher_comment);
        let _ = ws.write_string(row, 11, &r.work_status);
        let _ = ws.write_string(row, 12, &r.quiz_result);
    }
    let note_row = (rows.len() + 2) as u32;
    let note_fmt = Format::new().set_italic().set_font_color(Color::RGB(0x555555)).set_font_size(10);
    let _ = ws.write_string_with_format(
        note_row,
        0,
        format!("说明：本文件导出自校内服务器（{class_name}），仅限校内教学使用。自动得分仅作参考，评价以教师给出的等级与评语为准。"),
        &note_fmt,
    );
    wb.save_to_buffer().map_err(|e| e.to_string())
}

pub fn build_grades_csv(rows: &[GradeExportRow]) -> Vec<u8> {
    let header = "学号,姓名,班级,单元编号,单元名称,运行次数,求助次数,最好结果,自动得分(参考),教师评价等级,教师评语,最近作品,原理测验 / 徽章";
    let mut lines = Vec::with_capacity(rows.len() + 1);
    lines.push(header.to_string());
    for r in rows {
        let best = match (r.best_outcome.as_deref(), r.best_duration_s) {
            (Some("completed"), Some(d)) => format!("完成 {d} 秒"),
            (Some(o), _) => t_outcome(o).to_string(),
            _ => "未完成".to_string(),
        };
        let score = r.auto_score_ref.map(|s| s.to_string()).unwrap_or_else(|| "-".to_string());
        let grade = r
            .teacher_grade
            .as_deref()
            .map(|g| t_grade(g).to_string())
            .unwrap_or_else(|| "待评价".to_string());
        let line = [
            r.student_no.clone(),
            r.name.clone(),
            r.class_name.clone(),
            r.unit_id.clone(),
            r.unit_title.clone(),
            r.run_count.to_string(),
            r.help_count.to_string(),
            best,
            score,
            grade,
            r.teacher_comment.clone(),
            r.work_status.clone(),
            r.quiz_result.clone(),
        ]
        .iter()
        .map(|s| escape_csv_cell(s))
        .collect::<Vec<_>>()
        .join(",");
        lines.push(line);
    }
    format!("\u{FEFF}{}", lines.join("\r\n")).into_bytes()
}

fn redact_value(val: &Value, sorted_forbidden: &[String]) -> Value {
    match val {
        Value::String(s) => {
            let mut out = s.clone();
            for bad in sorted_forbidden {
                out = out.replace(bad, "[REDACTED]");
            }
            Value::String(out)
        }
        Value::Array(arr) => Value::Array(arr.iter().map(|v| redact_value(v, sorted_forbidden)).collect()),
        Value::Object(map) => {
            let mut next = serde_json::Map::new();
            for (k, v) in map {
                next.insert(k.clone(), redact_value(v, sorted_forbidden));
            }
            Value::Object(next)
        }
        other => other.clone(),
    }
}

pub fn build_diagnostic_zip(
    server_info: &Value,
    license_summary: &Value,
    metrics_summary: &Value,
    audit_logs: &Value,
    seat_statuses: &Value,
    forbidden_strings: &[String],
) -> Result<Vec<u8>, String> {
    let mut unique: HashSet<String> = HashSet::new();
    for s in forbidden_strings {
        if s.chars().count() >= 2 {
            unique.insert(s.clone());
        }
    }
    let mut sorted: Vec<String> = unique.into_iter().collect();
    sorted.sort_by_key(|b| std::cmp::Reverse(b.len()));

    let to_safe_json = |val: &Value| -> Result<String, String> {
        let redacted = redact_value(val, &sorted);
        let text = serde_json::to_string_pretty(&redacted).map_err(|e| e.to_string())?;
        for bad in &sorted {
            let is_short_num = bad.len() <= 3 && bad.chars().all(|c| c.is_ascii_digit());
            if !is_short_num && text.contains(bad.as_str()) {
                return Err("NF-07 诊断包脱敏断言未通过".to_string());
            }
        }
        Ok(text)
    };

    let mut buf = Vec::new();
    {
        let mut zip = ZipWriter::new(Cursor::new(&mut buf));
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let entries = [
            ("server_info.json", to_safe_json(server_info)?),
            ("license_summary.json", to_safe_json(license_summary)?),
            ("metrics_anonymized.json", to_safe_json(metrics_summary)?),
            ("seat_registry.json", to_safe_json(seat_statuses)?),
            ("audit_logs_redacted.json", to_safe_json(audit_logs)?),
            (
                "PRIVACY_STATEMENT.txt",
                "YQ Arena 具身智能教育实训平台排障诊断包\n本诊断包已自动隐去所有学生姓名、学号、花名册与作品程序内容。\n".to_string(),
            ),
        ];
        for (name, content) in entries {
            zip.start_file(name, opts).map_err(|e| e.to_string())?;
            zip.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
        }
        zip.finish().map_err(|e| e.to_string())?;
    }
    Ok(buf)
}

pub fn build_lab_policy_kit_zip(
    server_url: &str,
    school_name: &str,
    venue_name: &str,
    files: &HashMap<String, String>,
) -> Result<Vec<u8>, String> {
    let candidate_url = if server_url.trim().is_empty() {
        "http://127.0.0.1:8780"
    } else {
        server_url.trim()
    };
    let safe_url = validate_lab_server_url(candidate_url)?;
    let safe_url_xml = escape_html(&safe_url);
    let safe_school = sanitize_shell_display_text(school_name);
    let safe_venue = sanitize_shell_display_text(venue_name);
    let mut buf = Vec::new();
    {
        let mut zip = ZipWriter::new(Cursor::new(&mut buf));
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for (name, content) in files {
            zip.start_file(name, opts).map_err(|e| e.to_string())?;
            let rendered = if name.to_ascii_lowercase().ends_with(".xml") {
                content.replace("__YQ_SERVER_URL__", &safe_url_xml)
            } else {
                content.replace("__YQ_SERVER_URL__", &safe_url)
            };
            zip.write_all(rendered.as_bytes())
                .map_err(|e| e.to_string())?;
        }
        let apply_cmd = [
            "@echo off",
            "chcp 65001 >nul",
            "echo ============================================================",
            &format!("echo  YQ Arena 机房系统级策略部署（{safe_school} · {safe_venue}）"),
            &format!("echo  校内服务器地址：{safe_url}"),
            "echo  提示：支持附加参数，例如 -TargetUser Student01 或 -ServerUrl http://...",
            "echo ============================================================",
            &format!("powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"%~dp0apply-lab-policy.ps1\" -ServerUrl \"{safe_url}\" -LockTaskManager -DisableWinKeys -InstallWatchdogService %*"),
            "pause",
            "",
        ]
        .join("\r\n");
        let verify_cmd = [
            "@echo off",
            "chcp 65001 >nul",
            &format!("powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"%~dp0verify-lab-policy.ps1\" -ServerUrl \"{safe_url}\" %*"),
            "pause",
            "",
        ]
        .join("\r\n");
        let revert_cmd = [
            "@echo off",
            "chcp 65001 >nul",
            "echo 正在一键还原 Windows 机房策略（恢复任务管理器、Win 键与常规桌面）...",
            "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"%~dp0revert-lab-policy.ps1\" %*",
            "pause",
            "",
        ]
        .join("\r\n");

        for (name, content) in [
            ("1-管理员右键运行-启用系统策略.cmd", apply_cmd),
            ("2-管理员右键运行-检验机房状态.cmd", verify_cmd),
            ("3-管理员右键运行-一键还原策略.cmd", revert_cmd),
        ] {
            zip.start_file(name, opts).map_err(|e| e.to_string())?;
            zip.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
        }
        zip.finish().map_err(|e| e.to_string())?;
    }
    Ok(buf)
}

pub fn build_portfolio_printable_html(portfolio: &Value) -> String {
    let name = escape_html(portfolio["name"].as_str().unwrap_or(""));
    let student_no = escape_html(portfolio["student_no"].as_str().unwrap_or(""));
    let school_name = escape_html(portfolio["school_name"].as_str().unwrap_or(""));
    let class_name = escape_html(portfolio["class_name"].as_str().unwrap_or(""));
    let semester = escape_html(portfolio["semester"].as_str().unwrap_or(""));
    let generated_at = escape_html(portfolio["generated_at"].as_str().unwrap_or(""));
    let completed_units = portfolio["completed_units"].as_i64().unwrap_or(0);
    let total_runs = portfolio["total_runs"].as_i64().unwrap_or(0);
    let total_helps = portfolio["total_helps"].as_i64().unwrap_or(0);

    let badges = portfolio["earned_badges"].as_array().cloned().unwrap_or_default();
    let badges_box = if !badges.is_empty() {
        let chips: String = badges
            .iter()
            .map(|b| {
                format!(
                    r#"<span class="badge-chip">{}（{}）</span>"#,
                    escape_html(b["badge_name"].as_str().unwrap_or("")),
                    escape_html(b["unit_title"].as_str().unwrap_or(""))
                )
            })
            .collect();
        format!(r#"<div class="badges-box"><strong>已点亮具身智能徽章：</strong><div>{chips}</div></div>"#)
    } else {
        String::new()
    };

    let rows: String = portfolio["units"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .map(|u| {
                    let best = match (u["best_outcome"].as_str(), u["best_duration_s"].as_f64()) {
                        (Some("completed"), Some(d)) => format!("完成 {d} 秒"),
                        (Some(o), _) => t_outcome(o).to_string(),
                        _ => "未完成".to_string(),
                    };
                    let quiz_html = if u["quiz_passed"].as_bool().unwrap_or(false)
                        && u["badge_name"].as_str().is_some()
                    {
                        format!(
                            r#"<span class="badge-ok">✓ {}</span>"#,
                            escape_html(u["badge_name"].as_str().unwrap_or(""))
                        )
                    } else if u["quiz_total"].as_i64().unwrap_or(0) > 0 {
                        format!(
                            "{}/{} 题",
                            u["quiz_correct"].as_i64().unwrap_or(0),
                            u["quiz_total"].as_i64().unwrap_or(0)
                        )
                    } else {
                        "—".to_string()
                    };
                    let grade = u["teacher_grade"].as_str().map(t_grade).unwrap_or("待评价");
                    let comment = u["comment"].as_str().unwrap_or("");
                    format!(
                        r#"<tr><td><strong>{}</strong><div class="sub">{} · {}</div><div class="sub">最近作品 · {}</div></td><td>{}</td><td>{} 次</td><td>{}</td><td><span class="badge">{}</span></td><td>{}</td></tr>"#,
                        escape_html(u["title"].as_str().unwrap_or("")),
                        escape_html(u["unit_id"].as_str().unwrap_or("")),
                        escape_html(u["scene_name"].as_str().unwrap_or("")),
                        work_label(&u["latest_work"]),
                        escape_html(&best),
                        u["run_count"].as_i64().unwrap_or(0),
                        quiz_html,
                        escape_html(grade),
                        if comment.is_empty() { "—".to_string() } else { escape_html(comment) },
                    )
                })
                .collect()
        })
        .unwrap_or_default();

    let tbody = if rows.is_empty() {
        r#"<tr><td colspan="6" style="text-align:center;color:#7b8794;padding:24px;">本学期暂无运行记录</td></tr>"#.to_string()
    } else {
        rows
    };

    format!(
        r#"<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><title>学习档案 - {name}（{student_no}）</title><style>@page{{size:A4 portrait;margin:16mm;}}body{{font-family:"PingFang SC","Microsoft YaHei",sans-serif;color:#1f2933;margin:0;padding:24px;background:#fff;}}.header{{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #0E3386;padding-bottom:12px;margin-bottom:18px;}}.brand{{font-size:13px;color:#0E3386;font-weight:700;}}h1{{margin:4px 0 0;font-size:24px;}}.meta{{text-align:right;font-size:13px;color:#52606d;}}.kpi-row{{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px;}}.kpi{{border:1px solid #d9d6cc;border-radius:8px;padding:12px 14px;background:#f8f7f3;}}.kpi .label{{font-size:12px;color:#616e7c;}}.kpi .val{{font-size:22px;font-weight:700;margin-top:4px;}}.badges-box{{margin-bottom:16px;padding:10px 14px;border:1px solid #b6dfc7;border-radius:8px;background:#f3faf6;font-size:12px;color:#1d5c3b;}}.badge-chip{{display:inline-block;margin:4px 6px 0 0;padding:2px 10px;border-radius:999px;background:#236b46;color:#fff;font-weight:600;}}table{{width:100%;border-collapse:collapse;font-size:13px;}}th{{background:#f1f0ea;text-align:left;padding:9px 10px;border-bottom:1.5px solid #cbd2d9;}}td{{padding:9px 10px;border-bottom:1px solid #e4e7eb;vertical-align:top;}}.sub{{font-size:11px;color:#7b8794;margin-top:2px;}}.badge{{display:inline-block;padding:2px 10px;border-radius:999px;background:#eaf0fb;color:#0E3386;font-weight:600;font-size:12px;}}.badge-ok{{display:inline-block;padding:2px 8px;border-radius:999px;background:#e9f5ee;color:#1d5c3b;font-weight:600;font-size:11px;}}.footer{{margin-top:24px;padding-top:10px;border-top:1px solid #e4e7eb;font-size:11px;color:#7b8794;display:flex;justify-content:space-between;}}@media print{{.no-print{{display:none;}}body{{padding:0;}}}}.print-btn{{margin-bottom:16px;padding:8px 18px;background:#0E3386;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:14px;}}</style></head><body><button class="print-btn no-print" onclick="window.print()">打印 / 另存为 PDF</button><div class="header"><div><div class="brand">YQ Arena 具身智能教育实训平台 · 学习档案</div><h1>{name} · 学号 {student_no}</h1></div><div class="meta"><div>{school_name}</div><div>{class_name} · {semester}</div></div></div><div class="kpi-row"><div class="kpi"><div class="label">完成单元</div><div class="val">{completed_units} 个</div></div><div class="kpi"><div class="label">累计运行</div><div class="val">{total_runs} 次</div></div><div class="kpi"><div class="label">获得原理徽章</div><div class="val">{} 枚</div></div><div class="kpi"><div class="label">举手求助</div><div class="val">{total_helps} 次</div></div></div>{badges_box}<table><thead><tr><th>单元</th><th>最好结果</th><th>运行</th><th>原理测验 / 徽章</th><th>教师评价</th><th>教师评语</th></tr></thead><tbody>{tbody}</tbody></table><div class="footer"><span>说明：本档案由校内预装服务器生成，仅限校内使用。评价结论以教师依据量规给出的等级与评语为准。</span><span>生成时间：{generated_at}</span></div></body></html>"#,
        badges.len()
    )
}

pub fn build_meter_statement_csv(entries: &[Value]) -> Vec<u8> {
    let header = "序号,时间,类型,口径,点数变动,结余点数,批次/班级,座位号,学员/点卡编号,说明";
    let mut lines = vec![header.to_string()];
    for e in entries {
        let et = e["entry_type"].as_str().unwrap_or("");
        let label = match et {
            "recharge" => "离线点卡充值",
            "study_tour_deduct" => "研学体验核销(1点=1人次)",
            "study_tour_grace_refund" => "10分钟内退座退回",
            _ => "公办430课后核销(1点=4课时)",
        };
        let bm = match e["billing_mode"].as_str() {
            Some("afterschool_430") => "430课后社团",
            Some("study_tour") => "研学体验",
            _ => "-",
        };
        let delta = e["delta_points"].as_i64().unwrap_or(0);
        let seat = e["seat_no"]
            .as_i64()
            .map(|n| format!("{n:02} 号"))
            .unwrap_or_else(|| "-".to_string());
        let ts: String = e["created_at"]
            .as_str()
            .unwrap_or("")
            .replace('T', " ")
            .chars()
            .take(19)
            .collect();
        let ref_id = e["voucher_id"]
            .as_str()
            .or_else(|| e["student_key"].as_str())
            .unwrap_or("-");
        let row = [
            e["id"].as_i64().unwrap_or(0).to_string(),
            ts,
            label.to_string(),
            bm.to_string(),
            if delta > 0 { format!("+{delta}") } else { delta.to_string() },
            e["balance_after"].as_i64().unwrap_or(0).to_string(),
            e["class_id"].as_str().unwrap_or("-").to_string(),
            seat,
            ref_id.to_string(),
            e["detail"].as_str().unwrap_or("").to_string(),
        ]
        .iter()
        .map(|s| escape_csv_cell(s))
        .collect::<Vec<_>>()
        .join(",");
        lines.push(row);
    }
    format!("\u{FEFF}{}", lines.join("\r\n")).into_bytes()
}

#[allow(clippy::too_many_arguments)]
pub fn build_meter_statement_html(
    school_name: &str,
    venue_name: &str,
    server_serial: &str,
    balance: i64,
    total_recharged: i64,
    total_consumed: i64,
    entries: &[Value],
    generated_at: &str,
) -> String {
    let rows: String = entries
        .iter()
        .map(|e| {
            let delta = e["delta_points"].as_i64().unwrap_or(0);
            let bm = match e["billing_mode"].as_str() {
                Some("afterschool_430") => "公办 430 社团",
                Some("study_tour") => "研学体验",
                _ => "充值",
            };
            let ts: String = e["created_at"]
                .as_str()
                .unwrap_or("")
                .replace('T', " ")
                .chars()
                .take(19)
                .collect();
            let color = if delta >= 0 { "#1D5C3B" } else { "#B91C1C" };
            let delta_s = if delta >= 0 { format!("+{delta}") } else { delta.to_string() };
            format!(
                r#"<tr><td>#{}</td><td>{}</td><td>{}</td><td style="font-weight:700;color:{color}">{delta_s}</td><td>{}</td><td>{}</td></tr>"#,
                e["id"].as_i64().unwrap_or(0),
                escape_html(&ts),
                escape_html(bm),
                e["balance_after"].as_i64().unwrap_or(0),
                escape_html(e["detail"].as_str().unwrap_or("")),
            )
        })
        .collect();
    let tbody = if rows.is_empty() {
        r#"<tr><td colspan="6" style="text-align:center;color:#64748B;padding:20px;">暂无核销流水</td></tr>"#.to_string()
    } else {
        rows
    };
    format!(
        r#"<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><title>研学与课后点数核销明细对账单 - {}</title><style>body{{font-family:"PingFang SC","Microsoft YaHei",sans-serif;color:#0F172A;margin:0;padding:24px;}}.head{{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #0E3386;padding-bottom:12px;margin-bottom:16px;}}.kpis{{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:16px;}}.kpi{{border:1px solid #E2E8F0;border-radius:8px;padding:10px 12px;background:#F8FAFC;}}table{{width:100%;border-collapse:collapse;font-size:12px;}}th{{background:#EFF3F8;text-align:left;padding:8px;border-bottom:1.5px solid #CBD5E1;}}td{{padding:7px 8px;border-bottom:1px solid #E2E8F0;}}.note{{margin-top:16px;padding:10px 12px;background:#FFF3EC;border:1px solid #F4C4AC;border-radius:8px;font-size:12px;color:#9A3412;}}@media print{{.no-print{{display:none;}}}}</style></head><body><button class="no-print" onclick="window.print()">打印 / 另存为 PDF 对账单</button><div class="head"><div><div style="font-size:12px;font-weight:700;color:#0E3386;">YQ Arena 具身智能教育实训平台 · 商业计次对账凭证</div><h1 style="margin:4px 0 0;font-size:22px;">研学 / 430 课后点数核销明细与对账单</h1></div><div style="text-align:right;font-size:12px;color:#475569;"><div>{} · {}</div><div>设备序列号：{}</div></div></div><div class="kpis"><div class="kpi"><div>累计充值点数</div><div style="font-size:20px;font-weight:800;">{total_recharged} 点</div></div><div class="kpi"><div>累计净核销点数</div><div style="font-size:20px;font-weight:800;">{total_consumed} 点</div></div><div class="kpi"><div>当前剩余点数</div><div style="font-size:20px;font-weight:800;color:#0E3386;">{balance} 点</div></div><div class="kpi"><div>代理/机构透明分成参考</div><div style="font-size:14px;font-weight:700;margin-top:6px;">80% / 20% 按核销结算</div></div></div><table><thead><tr><th>流水号</th><th>时间</th><th>核销口径</th><th>点数变动</th><th>结余</th><th>核销说明</th></tr></thead><tbody>{tbody}</tbody></table><div class="note">对账说明：本账单由校内预装服务器硬件绑定加密账本自动生成，防重放点卡均已校验唯一编号。生成时间：{}</div></body></html>"#,
        escape_html(school_name),
        escape_html(school_name),
        escape_html(venue_name),
        escape_html(server_serial),
        escape_html(generated_at),
    )
}

pub fn build_certificates_html(
    school_name: &str,
    class_name: &str,
    unit_titles: &[String],
    issued_date: &str,
    recipients: &[Value],
) -> String {
    let titles_joined = if unit_titles.is_empty() {
        "机器人自主巡检与控制".to_string()
    } else {
        unit_titles.join("、")
    };
    let cards: String = recipients
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let best_s = r["best_duration_s"]
                .as_f64()
                .map(|d| format!("，最快纪录 {d} 秒"))
                .unwrap_or_default();
            format!(
                r#"<section class="cert"><div class="inner"><div class="top-tag">YQ Arena 具身智能教育实训平台 · 实践结业凭证</div><h1>具身智能实践结业证书</h1><p class="lead">兹证明 <span class="name">{}</span>（编号：{}）</p><p class="body">积极参与 <strong>{}</strong>「{}」具身智能机器人实训实践，完成 {} 等实训挑战（成功达标 {} 次{best_s}），特发此证，以资鼓励。</p><div class="foot"><div><div>证书编号：YQ-CERT-{}-{:03}</div><div>颁发日期：{}</div></div><div class="seal"><strong>{}</strong><div>技术支持：珠海元企科技有限公司</div></div></div></div></section>"#,
                escape_html(r["display_name"].as_str().unwrap_or("")),
                escape_html(r["student_no"].as_str().unwrap_or("")),
                escape_html(school_name),
                escape_html(class_name),
                escape_html(&titles_joined),
                r["completed_count"].as_i64().unwrap_or(1),
                escape_html(&issued_date.replace('-', "")),
                i + 1,
                escape_html(issued_date),
                escape_html(school_name),
            )
        })
        .collect();
    let body = if cards.is_empty() {
        r#"<div style="text-align:center;padding:60px;">暂无符合结业条件的学生记录</div>"#.to_string()
    } else {
        cards
    };
    format!(
        r#"<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><title>具身智能实践结业证书 - {}</title><style>@page{{size:A4 landscape;margin:12mm;}}body{{font-family:"PingFang SC","Microsoft YaHei",serif;margin:0;padding:16px;background:#F1F5F9;color:#0F172A;}}.cert{{background:#fff;border:10px double #0E3386;border-radius:12px;padding:28px 36px;margin:0 auto 24px;max-width:980px;page-break-after:always;box-sizing:border-box;}}.inner{{border:2px solid #EA5B18;border-radius:8px;padding:36px 44px;text-align:center;}}.name{{font-size:28px;font-weight:900;color:#EA5B18;border-bottom:2px solid #EA5B18;padding:0 12px;}}.foot{{display:flex;justify-content:space-between;border-top:1px solid #E2E8F0;padding-top:16px;font-size:13px;}}@media print{{.no-print{{display:none;}}body{{background:#fff;padding:0;}}}}</style></head><body><button class="no-print" onclick="window.print()">批量打印 / 另存为 PDF 证书（共 {} 份）</button>{body}</body></html>"#,
        escape_html(class_name),
        recipients.len(),
    )
}

#[allow(clippy::too_many_arguments)]
pub fn build_semester_syllabus_html(
    school_name: &str,
    class_name: &str,
    template_title: &str,
    grade_band: &str,
    policy_alignment: &str,
    lessons: &[Value],
    generated_at: &str,
) -> String {
    let rows: String = lessons
        .iter()
        .map(|l| {
            let py = if l["enable_python_view"].as_bool().unwrap_or(false) {
                " · 开启 Python 代码对照"
            } else {
                ""
            };
            let stds = l["curriculum_standards"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join("；"))
                .unwrap_or_default();
            let objs = l["objectives"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join("；"))
                .unwrap_or_default();
            let tags = l["competition_tags"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| x.as_str()).take(2).collect::<Vec<_>>().join("；"))
                .unwrap_or_default();
            format!(
                r#"<tr><td style="text-align:center;font-weight:700;">第 {} 课时</td><td><strong>{}</strong><div class="sub">{} · {} 分钟{py}</div></td><td>{}<div class="sub">{}</div></td><td>{}</td><td>{}</td></tr>"#,
                l["lesson_no"].as_i64().unwrap_or(0),
                escape_html(l["title"].as_str().unwrap_or("")),
                escape_html(l["unit_id"].as_str().unwrap_or("")),
                l["duration_min"].as_i64().unwrap_or(40),
                escape_html(l["gd_2plus1_grade"].as_str().unwrap_or("")),
                escape_html(&stds),
                escape_html(&objs),
                escape_html(&tags),
            )
        })
        .collect();
    format!(
        r#"<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><title>校本人工智能课程教学大纲 - {}</title><style>body{{font-family:"PingFang SC","Microsoft YaHei",sans-serif;color:#0F172A;margin:0;padding:24px;}}table{{width:100%;border-collapse:collapse;font-size:12px;margin-top:12px;}}th{{background:#EFF3F8;padding:8px;text-align:left;border:1px solid #CBD5E1;}}td{{padding:8px;border:1px solid #E2E8F0;vertical-align:top;}}.sub{{font-size:11px;color:#64748B;margin-top:3px;}}@media print{{.no-print{{display:none;}}}}</style></head><body><button class="no-print" onclick="window.print()">打印 / 另存为 PDF 教学大纲</button><h1>{} · {}</h1><div>适用班级与学段：{}（{}）</div><div>政策与课标对标：{}</div><table><thead><tr><th>课时</th><th>课题与实训单元</th><th>新课标与广东“2+1”方案对标</th><th>核心学习目标</th><th>白名单赛事能力衔接</th></tr></thead><tbody>{rows}</tbody></table><p style="font-size:11px;color:#64748B;">生成时间：{} · 技术支持：珠海元企科技有限公司</p></body></html>"#,
        escape_html(school_name),
        escape_html(school_name),
        escape_html(template_title),
        escape_html(class_name),
        escape_html(grade_band),
        escape_html(policy_alignment),
        escape_html(generated_at),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csv_formula_injection_neutralization() {
        assert_eq!(escape_csv_cell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
        assert_eq!(escape_csv_cell("  =1+1"), "'  =1+1");
        assert_eq!(escape_csv_cell("\n=1+1"), "\"'\n=1+1\"");
        assert_eq!(escape_csv_cell("\r+1+1"), "\"'\r+1+1\"");
        assert_eq!(escape_csv_cell("\t@SUM(A1:A2)"), "'\t@SUM(A1:A2)");
        assert_eq!(escape_csv_cell("  -1+cmd"), "'  -1+cmd");
        assert_eq!(escape_csv_cell("-42.5"), "-42.5");
        assert_eq!(escape_csv_cell("-"), "-");
        assert_eq!(escape_csv_cell("normal"), "normal");
    }

    #[test]
    fn lab_policy_url_and_display_sanitization() {
        assert_eq!(
            validate_lab_server_url("http://192.168.10.5:8780/").unwrap(),
            "http://192.168.10.5:8780"
        );
        assert!(validate_lab_server_url("http://192.168.10.5:8780\" & calc.exe").is_err());
        assert!(validate_lab_server_url("http://192.168.10.5:8780?a=b").is_err());
        assert!(validate_lab_server_url("javascript:alert(1)").is_err());
        assert_eq!(
            sanitize_shell_display_text("实验小学 & calc.exe | %PATH% $(whoami)\r\n"),
            "实验小学  calc.exe  PATH whoami"
        );
    }
}
