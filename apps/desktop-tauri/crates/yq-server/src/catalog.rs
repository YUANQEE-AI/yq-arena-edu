use serde_json::{Map, Value};
use std::collections::HashMap;
use std::sync::OnceLock;

const CATALOG_JSON: &str = include_str!("../assets/catalog-bundle.json");

pub struct Catalog {
    pub raw: Value,
    pub app_version: String,
    pub runtime_version: String,
    pub curriculum_version_default: String,
    pub default_student_seats: i64,
    pub max_student_seats: i64,
    pub embedded_vendor_public_key_pem: String,
    pub demo_school_options: Vec<String>,
    pub units_by_id: HashMap<String, Value>,
    pub units_list: Vec<Value>,
    pub scenes_by_id: HashMap<String, Value>,
    pub scene_family_names: HashMap<String, String>,
    pub course_packs: Vec<Value>,
    pub semester_templates: Vec<Value>,
    pub error_catalog: Map<String, Value>,
    pub demo_seed_runs: Value,
}

static CATALOG: OnceLock<Catalog> = OnceLock::new();

pub fn catalog() -> &'static Catalog {
    CATALOG.get_or_init(|| {
        let raw: Value = serde_json::from_str(CATALOG_JSON)
            .expect("embedded catalog-bundle.json must be valid JSON");

        let app_version = raw["app_version"].as_str().unwrap_or("2.0.0").to_string();
        let runtime_version = raw["runtime_version"].as_str().unwrap_or("2.0.0").to_string();
        let curriculum_version_default = raw["curriculum_version_default"]
            .as_str()
            .unwrap_or("课程库 2027 春季 V2.0")
            .to_string();
        let default_student_seats = raw["default_student_seats"].as_i64().unwrap_or(45);
        let max_student_seats = raw["max_student_seats"].as_i64().unwrap_or(120);
        let embedded_vendor_public_key_pem = raw["embedded_vendor_public_key_pem"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let demo_school_options = raw["demo_school_options"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();

        let units_list = raw["units"].as_array().cloned().unwrap_or_default();
        let mut units_by_id = HashMap::new();
        for u in &units_list {
            if let Some(id) = u.pointer("/task/unit_id").and_then(|v| v.as_str()) {
                units_by_id.insert(id.to_string(), u.clone());
            }
        }

        let mut scenes_by_id = HashMap::new();
        if let Some(obj) = raw["scenes"].as_object() {
            for (k, v) in obj {
                scenes_by_id.insert(k.clone(), v.clone());
            }
        }

        let mut scene_family_names = HashMap::new();
        if let Some(obj) = raw["scene_family_names"].as_object() {
            for (k, v) in obj {
                if let Some(s) = v.as_str() {
                    scene_family_names.insert(k.clone(), s.to_string());
                }
            }
        }

        let course_packs = raw["course_packs"].as_array().cloned().unwrap_or_default();
        let semester_templates = raw["semester_templates"].as_array().cloned().unwrap_or_default();
        let error_catalog = raw["error_catalog"].as_object().cloned().unwrap_or_default();
        let demo_seed_runs = raw["demo_seed_runs"].clone();

        Catalog {
            raw,
            app_version,
            runtime_version,
            curriculum_version_default,
            default_student_seats,
            max_student_seats,
            embedded_vendor_public_key_pem,
            demo_school_options,
            units_by_id,
            units_list,
            scenes_by_id,
            scene_family_names,
            course_packs,
            semester_templates,
            error_catalog,
            demo_seed_runs,
        }
    })
}

pub fn get_unit_bundle(unit_id: &str) -> Option<&'static Value> {
    catalog().units_by_id.get(unit_id)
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

pub fn format_error_message(code: &str, audience: &str, vars: &[(&str, String)]) -> String {
    let Some(entry) = catalog().error_catalog.get(code) else {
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
