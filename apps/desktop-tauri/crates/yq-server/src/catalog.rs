use serde_json::{Map, Value};
use std::collections::HashMap;
use std::sync::OnceLock;

const CATALOG_JSON: &str = include_str!("../assets/catalog-bundle.json");

pub const SUPPORTED_LOCALES: [&str; 4] = ["zh-CN", "zh-TW", "pt-PT", "en-US"];

pub fn normalize_locale(raw: &str) -> &'static str {
    match raw.trim() {
        "zh-TW" | "zh-Hant" | "zh-HK" | "zh-MO" => "zh-TW",
        "pt-PT" | "pt-BR" | "pt" => "pt-PT",
        "en-US" | "en-GB" | "en" => "en-US",
        _ => "zh-CN",
    }
}

pub fn is_supported_locale(raw: &str) -> bool {
    SUPPORTED_LOCALES.contains(&raw.trim())
}

pub struct Catalog {
    pub raw: Value,
    pub app_version: String,
    pub runtime_version: String,
    pub curriculum_version_default: String,
    pub default_student_seats: i64,
    pub max_student_seats: i64,
    pub embedded_vendor_public_key_pem: String,
    pub demo_school_options: Vec<String>,
    unit_index_by_id: HashMap<String, usize>,
    pub units_list: Vec<Value>,
    pub scenes_by_id: HashMap<String, Value>,
    pub scene_family_names: HashMap<String, String>,
    pub course_packs: Vec<Value>,
    pub semester_templates: Vec<Value>,
    pub error_catalog: Map<String, Value>,
    pub error_catalog_i18n: Map<String, Value>,
    pub messages_zh_cn: Map<String, Value>,
    pub messages_zh_tw: Map<String, Value>,
    pub messages_pt_pt: Map<String, Value>,
    pub messages_en_us: Map<String, Value>,
    pub demo_seed_runs: Value,
}

static CATALOG: OnceLock<Catalog> = OnceLock::new();

pub fn catalog() -> &'static Catalog {
    CATALOG.get_or_init(|| {
        let mut raw: Value = serde_json::from_str(CATALOG_JSON)
            .expect("embedded catalog-bundle.json must be valid JSON");

        let mut obj = raw.as_object_mut();
        let take = |obj: &mut Option<&mut Map<String, Value>>, key: &str| -> Value {
            obj.as_mut()
                .and_then(|m| m.remove(key))
                .unwrap_or(Value::Null)
        };

        let app_version = take(&mut obj, "app_version")
            .as_str()
            .unwrap_or("2.0.0")
            .to_string();
        let runtime_version = take(&mut obj, "runtime_version")
            .as_str()
            .unwrap_or("2.0.0")
            .to_string();
        let curriculum_version_default = take(&mut obj, "curriculum_version_default")
            .as_str()
            .unwrap_or("课程库 2027 春季 V2.0")
            .to_string();
        let default_student_seats = take(&mut obj, "default_student_seats")
            .as_i64()
            .unwrap_or(45);
        let max_student_seats = take(&mut obj, "max_student_seats")
            .as_i64()
            .unwrap_or(200);
        let embedded_vendor_public_key_pem = take(&mut obj, "embedded_vendor_public_key_pem")
            .as_str()
            .unwrap_or("")
            .to_string();
        let demo_school_options = match take(&mut obj, "demo_school_options") {
            Value::Array(arr) => arr
                .into_iter()
                .filter_map(|v| match v {
                    Value::String(s) => Some(s),
                    _ => None,
                })
                .collect(),
            _ => Vec::new(),
        };

        let units_list = match take(&mut obj, "units") {
            Value::Array(arr) => arr,
            _ => Vec::new(),
        };
        let mut unit_index_by_id = HashMap::with_capacity(units_list.len());
        for (idx, u) in units_list.iter().enumerate() {
            if let Some(id) = u.pointer("/task/unit_id").and_then(|v| v.as_str()) {
                unit_index_by_id.insert(id.to_string(), idx);
            }
        }

        let scenes_by_id = match take(&mut obj, "scenes") {
            Value::Object(map) => map.into_iter().collect(),
            _ => HashMap::new(),
        };

        let scene_family_names = match take(&mut obj, "scene_family_names") {
            Value::Object(map) => map
                .into_iter()
                .filter_map(|(k, v)| match v {
                    Value::String(s) => Some((k, s)),
                    _ => None,
                })
                .collect(),
            _ => HashMap::new(),
        };

        let course_packs = match take(&mut obj, "course_packs") {
            Value::Array(arr) => arr,
            _ => Vec::new(),
        };
        let semester_templates = match take(&mut obj, "semester_templates") {
            Value::Array(arr) => arr,
            _ => Vec::new(),
        };
        let error_catalog = match take(&mut obj, "error_catalog") {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        let error_catalog_i18n = match take(&mut obj, "error_catalog_i18n") {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        let messages_zh_cn = match take(&mut obj, "messages_zh_cn") {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        let messages_zh_tw = match take(&mut obj, "messages_zh_tw") {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        let messages_pt_pt = match take(&mut obj, "messages_pt_pt") {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        let messages_en_us = match take(&mut obj, "messages_en_us") {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        let demo_seed_runs = take(&mut obj, "demo_seed_runs");

        Catalog {
            raw,
            app_version,
            runtime_version,
            curriculum_version_default,
            default_student_seats,
            max_student_seats,
            embedded_vendor_public_key_pem,
            demo_school_options,
            unit_index_by_id,
            units_list,
            scenes_by_id,
            scene_family_names,
            course_packs,
            semester_templates,
            error_catalog,
            error_catalog_i18n,
            messages_zh_cn,
            messages_zh_tw,
            messages_pt_pt,
            messages_en_us,
            demo_seed_runs,
        }
    })
}

pub fn get_unit_bundle(unit_id: &str) -> Option<&'static Value> {
    let cat = catalog();
    cat.unit_index_by_id
        .get(unit_id)
        .and_then(|&idx| cat.units_list.get(idx))
}

pub fn get_scene_definition(scene_id: &str) -> &'static Value {
    let cat = catalog();
    cat.scenes_by_id
        .get(scene_id)
        .or_else(|| cat.scenes_by_id.get("SCN-XIAOQU-01"))
        .expect("default scene SCN-XIAOQU-01 must exist")
}

pub fn get_scene_family_name(scene_id: &str) -> &'static str {
    catalog()
        .scene_family_names
        .get(scene_id)
        .map(|s| s.as_str())
        .unwrap_or("未知场景")
}

pub fn get_trained_replay(unit_id: &str, override_scene_id: Option<&str>) -> Value {
    let Some(bundle) = get_unit_bundle(unit_id) else {
        return Value::Null;
    };
    let mut replay = bundle.get("trainedReplay").cloned().unwrap_or(Value::Null);
    if !replay.is_null() {
        if let Some(scene_id) = override_scene_id {
            if !scene_id.is_empty() {
                if let Some(obj) = replay.as_object_mut() {
                    obj.insert("sceneId".to_string(), Value::String(scene_id.to_string()));
                }
            }
        }
    }
    replay
}

pub fn get_semester_plan_template(template_id: &str) -> Option<&'static Value> {
    catalog().semester_templates.iter().find(|t| {
        t.get("template_id").and_then(|v| v.as_str()) == Some(template_id)
    })
}

pub fn can_switch_unit_to_scene(required_anchor_ids: &[String], target_scene_id: &str) -> (bool, Vec<String>) {
    let Some(scene) = catalog().scenes_by_id.get(target_scene_id) else {
        return (false, required_anchor_ids.to_vec());
    };
    let anchors = scene.get("defaultAnchors").and_then(|v| v.as_object());
    let missing: Vec<String> = required_anchor_ids
        .iter()
        .filter(|id| !anchors.is_some_and(|m| m.contains_key(id.as_str())))
        .cloned()
        .collect();
    (missing.is_empty(), missing)
}

pub fn get_messages_for_locale(locale: &str) -> &'static Map<String, Value> {
    let cat = catalog();
    match normalize_locale(locale) {
        "zh-TW" => &cat.messages_zh_tw,
        "pt-PT" => &cat.messages_pt_pt,
        "en-US" => &cat.messages_en_us,
        _ => &cat.messages_zh_cn,
    }
}

pub fn format_error_message_localized(
    code: &str,
    audience: &str,
    vars: &[(&str, String)],
    locale: &str,
) -> String {
    let cat = catalog();
    let norm = normalize_locale(locale);
    let localized_entry = if norm != "zh-CN" {
        cat.error_catalog_i18n
            .get(norm)
            .and_then(|m| m.get(code))
    } else {
        None
    };
    let Some(entry) = localized_entry.or_else(|| cat.error_catalog.get(code)) else {
        return format!("错误 {code}");
    };
    let student_msg = entry.get("studentMessage").and_then(|v| v.as_str());
    let staff_msg = entry.get("staffMessage").and_then(|v| v.as_str());
    let situation = entry.get("situation").and_then(|v| v.as_str()).unwrap_or(code);
    let raw = if audience == "student" {
        student_msg.or(staff_msg).unwrap_or(situation)
    } else {
        staff_msg.or(student_msg).unwrap_or(situation)
    };
    let mut out = raw.to_string();
    for (k, v) in vars {
        out = out.replace(&format!("{{{k}}}"), v);
    }
    out
}

pub fn format_error_message(code: &str, audience: &str, vars: &[(&str, String)]) -> String {
    format_error_message_localized(code, audience, vars, "zh-CN")
}

/// Resolve legacy parameter names and incomplete teacher limits into the same
/// task specifications used during execution and historical replay.
pub fn normalize_lesson_settings(raw: &Value) -> Option<Value> {
    let task = &get_unit_bundle(raw["unit_id"].as_str()?)?["task"];
    if !matches!(raw["level"].as_i64(), Some(1..=4)) { return None; }
    let blocks = raw.get("allowed_blocks").filter(|b| !b.is_null()).unwrap_or(&task["blocks"]["whitelist"]).as_array()?;
    let mut allowed = Vec::new();
    for block in blocks {
        if block.as_str()?.trim().is_empty() { return None; }
        if !allowed.contains(block) { allowed.push(block.clone()); }
    }
    let mut specs: Vec<Value> = Vec::new();
    let params = task["params"].as_array()?;
    if let Some(input) = raw.get("open_params").filter(|v| !v.is_null()) {
        for item in input.as_array()? {
            let name = item.as_str().or_else(|| item["name"].as_str())?;
            if specs.iter().any(|p| p["name"] == name) { return None; }
            let base = params.iter().find(|p| p["name"] == name)?;
            let read = |key: &str| item.get(key).filter(|v| !v.is_null()).unwrap_or(&base[key]).as_f64();
            let min = read("min")?;
            let max = read("max")?;
            let step = read("step")?;
            if min < base["min"].as_f64()? - 1e-6 || max > base["max"].as_f64()? + 1e-6 || min > max || step <= 0.0 {
                return None;
            }
            let default = match item.get("default").filter(|v| !v.is_null()) {
                Some(v) => v.as_f64()?,
                None => base["default"].as_f64()?.clamp(min, max),
            };
            if default < min || default > max { return None; }
            let mut spec = base.clone();
            spec["min"] = Value::from(min);
            spec["max"] = Value::from(max);
            spec["step"] = Value::from(step);
            spec["default"] = Value::from(default);
            specs.push(spec);
        }
    }
    let mut unit = raw.clone();
    unit["open_params"] = Value::Array(specs);
    unit["allowed_blocks"] = Value::Array(allowed);
    Some(unit)
}

pub fn max_open_params_for_level(level: i64) -> usize {
    let key = level.to_string();
    catalog()
        .raw
        .pointer(&format!("/max_open_params_by_level/{key}"))
        .and_then(|v| v.as_u64())
        .map(|n| n as usize)
        .unwrap_or(match level {
            1 => 1,
            2 => 2,
            3 => 3,
            _ => 4,
        })
}

pub fn t_grade(grade: &str) -> &str {
    match grade {
        "excellent" => "优秀",
        "good" => "良好",
        "keep_going" => "加油",
        other => other,
    }
}

pub fn t_outcome(outcome: &str) -> &str {
    match outcome {
        "completed" => "完成",
        "incomplete" => "未完成",
        "collision" => "碰撞",
        "timeout" => "超时",
        "aborted" => "中止",
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_serves_all_four_locales_and_e410() {
        for loc in SUPPORTED_LOCALES {
            assert!(!get_messages_for_locale(loc).is_empty(), "messages missing for {loc}");
            let msg_staff = format_error_message_localized("E410", "staff", &[], loc);
            let msg_student = format_error_message_localized("E410", "student", &[], loc);
            assert!(!msg_staff.contains("错误 E410"), "E410 missing for {loc} staff");
            assert!(!msg_student.contains("错误 E410"), "E410 missing for {loc} student");
        }
        assert_eq!(normalize_locale("zh-TW"), "zh-TW");
        assert_eq!(normalize_locale("pt-PT"), "pt-PT");
        assert_eq!(normalize_locale("en-US"), "en-US");
        assert_eq!(normalize_locale("zh-CN"), "zh-CN");
    }
}
