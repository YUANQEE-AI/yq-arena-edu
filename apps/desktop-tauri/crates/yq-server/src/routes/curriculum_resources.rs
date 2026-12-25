use crate::catalog::{
    can_switch_unit_to_scene, catalog, get_scene_definition, get_scene_family_name,
    get_semester_plan_template, get_trained_replay, get_unit_bundle, max_open_params_for_level,
};
use crate::exports::build_semester_syllabus_html;
use crate::state::{api_error, content_disposition_attachment, AppState};
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::Utc;
use rand::RngCore;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/resources/manifest", get(resources_manifest))
        .route("/api/v1/resources/units/:unit_id", get(resource_unit))
        .route("/api/v1/curriculum/catalog", get(curriculum_catalog))
        .route("/api/v1/curriculum/framework", get(curriculum_framework))
        .route("/api/v1/curriculum/check-scene-switch", get(check_scene_switch))
        .route("/api/v1/curriculum/semester-templates", get(semester_templates))
        .route("/api/v1/lesson-plans/import-semester", post(import_semester))
        .route("/api/v1/exports/syllabus", get(export_syllabus))
}

async fn resources_manifest(State(state): State<AppState>) -> Json<Value> {
    let auth = state.db.get_authorized_pack_ids();
    let units: Vec<Value> = catalog()
        .units_list
        .iter()
        .filter(|u| {
            u.pointer("/task/pack_id")
                .and_then(|v| v.as_str())
                .is_some_and(|p| auth.contains(p))
        })
        .map(|u| {
            let mut h = Sha256::new();
            h.update(serde_json::to_string(&u["task"]).unwrap_or_default().as_bytes());
            let ck: String = hex::encode(h.finalize()).chars().take(16).collect();
            json!({
                "unit_id": u["task"]["unit_id"],
                "pack_id": u["task"]["pack_id"],
                "scene_id": u["task"]["scene"]["scene_id"],
                "version": u["task"]["scene"]["version"],
                "checksum": ck,
            })
        })
        .collect();
    Json(json!({ "ok": true, "count": units.len(), "units": units }))
}

#[derive(Deserialize)]
struct UnitQuery {
    scene_id: Option<String>,
}

async fn resource_unit(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(unit_id): Path<String>,
    Query(q): Query<UnitQuery>,
) -> Response {
    let Some(bundle) = get_unit_bundle(&unit_id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "单元不存在" }))).into_response();
    };
    // P1-7: Enforce E410 -> E408 (including perpetual meter_security_locked) -> E405
    if state.cloud_control.get_state().locked {
        return api_error(StatusCode::FORBIDDEN, "E410", "staff", &[], None);
    }
    let cfg = state.db.get_config();
    let eval_lic = state.db.evaluate_current_license();
    if matches!(eval_lic.license_type.as_str(), "demo" | "subscription")
        || eval_lic.meter_enabled
        || cfg.meter_security_locked
    {
        if let Err((code, reason)) = state.db.check_and_touch_monotonic_clock_async(Utc::now()).await {
            return api_error(StatusCode::FORBIDDEN, code, "staff", &[], Some(json!({ "detail": reason })));
        }
    }
    if eval_lic.license_type == "demo" && eval_lic.expired {
        return api_error(StatusCode::FORBIDDEN, "E405", "staff", &[], None);
    }
    let demo_active = eval_lic.license_type == "demo" && !eval_lic.expired;
    let auth_packs = state.db.get_authorized_pack_ids();
    if !demo_active {
        let pack_id = bundle.pointer("/task/pack_id").and_then(|v| v.as_str()).unwrap_or("");
        if !auth_packs.contains(pack_id) {
            return api_error(StatusCode::FORBIDDEN, "E403", "staff", &[], None);
        }
    }
    let default_sid = bundle.pointer("/task/scene/scene_id").and_then(|v| v.as_str()).unwrap_or("");
    let scene_id = q
        .scene_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_sid);
    let Some(scene_def) = catalog().scenes_by_id.get(scene_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "message": format!("目标场景 {scene_id} 不存在") })),
        )
            .into_response();
    };
    if !demo_active {
        let scene_pack_id = scene_def.get("packId").and_then(|v| v.as_str()).unwrap_or("");
        if !scene_pack_id.is_empty() && !auth_packs.contains(scene_pack_id) {
            return api_error(StatusCode::FORBIDDEN, "E403", "staff", &[], None);
        }
    }

    let mut task = bundle["task"].clone();
    if let Some(s_obj) = task.get_mut("scene").and_then(|v| v.as_object_mut()) {
        s_obj.insert("scene_id".to_string(), Value::String(scene_id.to_string()));
        if scene_id != default_sid {
            if let (Some(task_anchors), Some(scene_anchors)) = (
                s_obj.get_mut("anchors").and_then(|v| v.as_array_mut()),
                scene_def.get("defaultAnchors").and_then(|v| v.as_object()),
            ) {
                for anchor in task_anchors.iter_mut() {
                    let Some(a_obj) = anchor.as_object_mut() else { continue };
                    let Some(aid) = a_obj.get("id").and_then(|v| v.as_str()).map(str::to_string) else { continue };
                    let Some(custom) = scene_anchors.get(&aid).and_then(|v| v.as_object()) else { continue };
                    if let Some(lbl) = custom.get("label").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                        a_obj.insert("label".to_string(), Value::String(lbl.to_string()));
                    }
                    if let Some(st) = custom.get("signText").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                        a_obj.insert("signText".to_string(), Value::String(st.to_string()));
                    }
                    if let Some(mv) = custom.get("meterValue").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                        a_obj.insert("meterValue".to_string(), Value::String(mv.to_string()));
                    }
                }
            }
        }
    }
    let is_staff = state
        .require_role(&headers, None, &["teacher", "admin"])
        .is_ok();
    if !is_staff {
        // Redact quiz & predict_prompt answers & explanations from task.meta.lesson for unauthenticated callers
        if let Some(lesson_obj) = task.pointer_mut("/meta/lesson").and_then(|v| v.as_object_mut()) {
            lesson_obj.remove("answer_index");
            lesson_obj.remove("explanation");
            if let Some(pp_obj) = lesson_obj
                .get_mut("predict_prompt")
                .and_then(|v| v.as_object_mut())
            {
                pp_obj.remove("answer_index");
                pp_obj.remove("explanation");
            }
            if let Some(quiz_arr) = lesson_obj.get_mut("quiz").and_then(|v| v.as_array_mut()) {
                for q_item in quiz_arr {
                    if let Some(qm) = q_item.as_object_mut() {
                        qm.remove("answer_index");
                        qm.remove("explanation");
                    }
                }
            }
        }
    }
    let mut payload = json!({
        "ok": true,
        "task": task,
        "scene": scene_def,
        "initial_program": bundle["initialProgram"],
        "trained_replay": get_trained_replay(&unit_id, q.scene_id.as_deref()),
    });
    if is_staff {
        let m = payload.as_object_mut().unwrap();
        m.insert("reference_program".to_string(), bundle["referenceProgram"].clone());
        m.insert("teacher_guide_md".to_string(), bundle["teacherGuideMd"].clone());
        m.insert("slide_outline".to_string(), bundle["slideOutline"].clone());
    }
    Json(payload).into_response()
}

#[derive(Deserialize)]
struct CatalogQuery {
    level: Option<String>,
    grade: Option<String>,
    scene: Option<String>,
    robot: Option<String>,
    domain: Option<String>,
    duration: Option<String>,
    pack_id: Option<String>,
    search: Option<String>,
}

async fn curriculum_catalog(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<CatalogQuery>,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher", "admin"]) {
        return r;
    }
    let cat = catalog();
    let auth_packs = state.db.get_authorized_pack_ids();
    let installed_packs = state.db.get_installed_pack_ids();

    let packs: Vec<Value> = cat
        .course_packs
        .iter()
        .map(|p| {
            let pid = p["pack_id"].as_str().unwrap_or("");
            let ptype = p["type"].as_str().unwrap_or("");
            let is_auth = auth_packs.contains(pid);
            let mut obj = p.clone();
            if let Some(m) = obj.as_object_mut() {
                m.insert("authorized".to_string(), json!(is_auth));
                m.insert("installed".to_string(), json!(installed_packs.contains(pid)));
                m.insert(
                    "status".to_string(),
                    json!(if is_auth { "unlocked" } else if ptype == "competition" { "phase2" } else { "purchasable" }),
                );
            }
            obj
        })
        .collect();

    let mut units: Vec<Value> = cat
        .units_list
        .iter()
        .map(|u| {
            let t = &u["task"];
            let pack_id = t["pack_id"].as_str().unwrap_or("");
            let unlocked = auth_packs.contains(pack_id);
            let pack = cat.course_packs.iter().find(|p| p["pack_id"].as_str() == Some(pack_id));
            let scene_id = t.pointer("/scene/scene_id").and_then(|v| v.as_str()).unwrap_or("");
            let scene_name = get_scene_family_name(scene_id);
            let mut item = json!({
                "unit_id": t["unit_id"],
                "title": t["title"],
                "pack_id": pack_id,
                "pack_name": pack.and_then(|p| p["name"].as_str()).unwrap_or(pack_id),
                "pack_type": pack.and_then(|p| p["type"].as_str()).unwrap_or("base"),
                "authorized": unlocked,
                "scene_id": scene_id,
                "scene_name": scene_name,
                "goal_type": t.pointer("/goal/type").and_then(|v| v.as_str()).unwrap_or(""),
                "model_id": t["robot"]["model_id"],
                "levels": t["levels"],
                "grades": t["meta"]["grades"],
                "duration_min": t["meta"]["duration_min"],
                "domain": t["meta"]["domain"],
                "summary": t.pointer("/meta/summary").and_then(|v| v.as_str()).unwrap_or(""),
                "curriculum_standards": t.pointer("/meta/curriculum_standards").cloned().unwrap_or(json!([])),
                "gd_2plus1_grade": t.pointer("/meta/gd_2plus1_grade").and_then(|v| v.as_str()).unwrap_or(""),
                "competition_tags": t.pointer("/meta/competition_tags").cloned().unwrap_or(json!([])),
                "module_id": t.pointer("/meta/lesson/module_id").and_then(|v| v.as_str()).unwrap_or("control"),
                "module_name": t.pointer("/meta/lesson/module_name").and_then(|v| v.as_str()).unwrap_or("规划与控制决策"),
            });
            if unlocked {
                if let Some(m) = item.as_object_mut() {
                    m.insert("objectives".to_string(), t.pointer("/meta/objectives").cloned().unwrap_or(json!([])));
                    m.insert("safety".to_string(), t.pointer("/meta/safety").cloned().unwrap_or(json!([])));
                    m.insert("steps".to_string(), t.pointer("/meta/steps").cloned().unwrap_or(json!([])));
                    m.insert("whitelist".to_string(), t.pointer("/blocks/whitelist").cloned().unwrap_or(json!([])));
                    m.insert("params".to_string(), t.get("params").cloned().unwrap_or(json!([])));
                    m.insert("rubric".to_string(), t.get("rubric").cloned().unwrap_or(json!([])));
                    m.insert("anchors".to_string(), t.pointer("/scene/anchors").cloned().unwrap_or(json!([])));
                    m.insert("assets".to_string(), t.get("assets").cloned().unwrap_or(json!({})));
                    m.insert("lesson".to_string(), t.pointer("/meta/lesson").cloned().unwrap_or(Value::Null));
                    m.insert("teacher_guide_md".to_string(), u.get("teacherGuideMd").cloned().unwrap_or(Value::Null));
                    m.insert("slide_outline".to_string(), u.get("slideOutline").cloned().unwrap_or(json!([])));
                }
            }
            item
        })
        .collect();

    if let Some(ref lv_s) = q.level {
        if lv_s != "all" {
            if let Ok(lv) = lv_s.parse::<i64>() {
                units.retain(|u| {
                    let def = u.pointer("/levels/default").and_then(|v| v.as_i64()).unwrap_or(0);
                    let mn = u.pointer("/levels/min").and_then(|v| v.as_i64()).unwrap_or(0);
                    let mx = u.pointer("/levels/max").and_then(|v| v.as_i64()).unwrap_or(0);
                    def == lv || (lv >= mn && lv <= mx)
                });
            }
        }
    }
    if let Some(ref g) = q.grade {
        if g != "all" {
            units.retain(|u| u["grades"].as_array().is_some_and(|a| a.iter().any(|x| x.as_str() == Some(g))));
        }
    }
    if let Some(ref s) = q.scene {
        if s != "all" {
            units.retain(|u| u["scene_name"].as_str() == Some(s) || u["scene_id"].as_str() == Some(s));
        }
    }
    if let Some(ref r) = q.robot {
        if r != "all" {
            units.retain(|u| u["model_id"].as_str() == Some(r));
        }
    }
    if let Some(ref d) = q.domain {
        if d != "all" {
            units.retain(|u| u["domain"].as_str() == Some(d));
        }
    }
    if let Some(ref dur_s) = q.duration {
        if dur_s != "all" {
            if let Ok(dur) = dur_s.parse::<i64>() {
                units.retain(|u| u["duration_min"].as_i64() == Some(dur));
            }
        }
    }
    if let Some(ref pid) = q.pack_id {
        if pid != "all" {
            units.retain(|u| u["pack_id"].as_str() == Some(pid));
        }
    }
    if let Some(ref kw_raw) = q.search {
        let kw = kw_raw.trim().to_lowercase();
        if !kw.is_empty() {
            units.retain(|u| {
                u["title"].as_str().unwrap_or("").to_lowercase().contains(&kw)
                    || u["summary"].as_str().unwrap_or("").to_lowercase().contains(&kw)
                    || u["unit_id"].as_str().unwrap_or("").to_lowercase().contains(&kw)
            });
        }
    }

    let custom_scenes: Vec<Value> = cat
        .scenes_by_id
        .get("SCN-CAMPUS-CUSTOM-01")
        .map(|s| {
            vec![json!({
                "scene_id": s["sceneId"],
                "name": s["name"],
                "description": s["description"],
                "authorized": auth_packs.contains(s["packId"].as_str().unwrap_or("")),
            })]
        })
        .unwrap_or_default();

    Json(json!({
        "ok": true,
        "packs": packs,
        "units": units,
        "custom_scenes": custom_scenes,
        "framework": cat.raw["curriculum_framework"],
        "secondaryTracks": cat.raw["secondary_sim_tracks"],
        "virtualRobots": cat.raw["virtual_robot_specs"],
    }))
    .into_response()
}

async fn curriculum_framework() -> Json<Value> {
    let cat = catalog();
    Json(json!({
        "ok": true,
        "framework": cat.raw["curriculum_framework"],
        "secondaryTracks": cat.raw["secondary_sim_tracks"],
        "virtualRobots": cat.raw["virtual_robot_specs"],
    }))
}

#[derive(Deserialize)]
struct SwitchQuery {
    unit_id: Option<String>,
    target_scene_id: Option<String>,
}

async fn check_scene_switch(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<SwitchQuery>,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher"]) {
        return r;
    }
    let (Some(uid), Some(target_sid)) = (q.unit_id.as_deref(), q.target_scene_id.as_deref()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "参数缺失" }))).into_response();
    };
    let Some(bundle) = get_unit_bundle(uid) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "参数缺失" }))).into_response();
    };
    let orig_sid = bundle.pointer("/task/scene/scene_id").and_then(|v| v.as_str()).unwrap_or("");
    let orig_scene = get_scene_definition(orig_sid);
    let Some(target_scene) = catalog().scenes_by_id.get(target_sid) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "目标场景不存在" }))).into_response();
    };
    let orig_mode = orig_scene["mode"].as_str().unwrap_or("ground");
    let target_mode = target_scene["mode"].as_str().unwrap_or("ground");
    if orig_mode != target_mode {
        return Json(json!({
            "ok": true,
            "compatible": false,
            "missing": [format!("场景模式不匹配（需要{}场景）", if orig_mode == "tabletop" { "桌面机械臂" } else { "地面移动" })],
        }))
        .into_response();
    }
    let mut req_set = HashSet::new();
    if orig_mode != "tabletop" {
        req_set.insert("start".to_string());
    }
    for key in ["anchors", "photo_at", "recognize_at", "read_meter_at"] {
        if let Some(arr) = bundle.pointer(&format!("/task/goal/{key}")).and_then(|v| v.as_array()) {
            for item in arr {
                if let Some(s) = item.as_str() {
                    req_set.insert(s.to_string());
                }
            }
        }
    }
    if let Some(map) = bundle.pointer("/task/goal/placements").and_then(|v| v.as_object()) {
        for (k, v) in map {
            req_set.insert(k.clone());
            if let Some(vs) = v.as_str() {
                req_set.insert(vs.to_string());
            }
        }
    }
    let req_ids: Vec<String> = req_set.into_iter().collect();
    let (compatible, missing) = can_switch_unit_to_scene(&req_ids, target_sid);
    Json(json!({ "ok": true, "compatible": compatible, "missing": missing })).into_response()
}

async fn semester_templates(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    if let Err(r) = state.require_role(&headers, None, &["teacher", "admin"]) {
        return r;
    }
    Json(json!({ "ok": true, "templates": catalog().semester_templates })).into_response()
}

async fn import_semester(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let user = match state.require_role(&headers, None, &["teacher"]) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let Some(class_id) = body.get("class_id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请选择目标班级与学期课标套餐" }))).into_response();
    };
    let Some(template_id) = body.get("template_id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "请选择目标班级与学期课标套餐" }))).into_response();
    };
    let cls: Option<(String, i64)> = state.db.with_conn(|c| {
        c.query_row("SELECT name, archived FROM classes WHERE class_id = ?1", params![class_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .ok()
            .flatten()
    });
    let Some((class_name, archived)) = cls else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "班级不存在" }))).into_response();
    };
    if archived != 0 {
        return (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "message": "已归档班级只读" }))).into_response();
    }
    let Some(tpl) = get_semester_plan_template(template_id) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "ok": false, "message": "学期课标套餐不存在" }))).into_response();
    };
    let lessons = tpl["lessons"].as_array().cloned().unwrap_or_default();
    let eval_lic = state.db.evaluate_current_license();
    let demo_active = eval_lic.license_type == "demo" && !eval_lic.expired;
    if !demo_active {
        let auth_packs = state.db.get_authorized_pack_ids();
        for lesson in &lessons {
            let uid = lesson["unit_id"].as_str().unwrap_or("");
            if let Some(bundle) = get_unit_bundle(uid) {
                let pid = bundle.pointer("/task/pack_id").and_then(|v| v.as_str()).unwrap_or("");
                if !auth_packs.contains(pid) {
                    return api_error(StatusCode::FORBIDDEN, "E402", "staff", &[], None);
                }
            }
        }
    }
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let tx_res: rusqlite::Result<Vec<String>> = state.db.with_conn(|c| {
        let tx = Transaction::new_unchecked(c, TransactionBehavior::Immediate)?;
        let mut created_ids = Vec::new();
        for lesson in &lessons {
            let uid = lesson["unit_id"].as_str().unwrap_or("");
            let Some(bundle) = get_unit_bundle(uid) else { continue };
            let mut rnd = [0u8; 3];
            rand::thread_rng().fill_bytes(&mut rnd);
            let lno = lesson["lesson_no"].as_i64().unwrap_or(0);
            let plan_id = format!("plan_sem_{template_id}_{lno}_{}_{}", Utc::now().timestamp_millis(), hex::encode(rnd));
            let level = lesson["level"].as_i64().unwrap_or(1);
            let max_p = max_open_params_for_level(level);
            let all_params = bundle.pointer("/task/params").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            let open_params: Vec<Value> = all_params.into_iter().take(max_p).collect();
            let units_json = json!([{
                "unit_id": uid,
                "level": level,
                "allowed_blocks": bundle.pointer("/task/blocks/whitelist").cloned().unwrap_or(json!([])),
                "open_params": open_params,
                "enable_python_view": lesson["enable_python_view"].as_bool().unwrap_or(false),
            }]);
            tx.execute(
                "INSERT INTO lesson_plans (plan_id, class_id, title, units_json, created_by, prep_duration_s, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, 60, ?6, ?6)",
                params![&plan_id, class_id, lesson["title"].as_str().unwrap_or(""), units_json.to_string(), &user.display_name, &now],
            )?;
            created_ids.push(plan_id);
        }
        tx.commit()?;
        Ok(created_ids)
    });
    let Ok(created_ids) = tx_res else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "ok": false, "message": "导入学期计划失败，请稍后重试" }))).into_response();
    };
    state.db.log_audit(
        &user.username,
        "teacher",
        "import_semester_plan",
        &format!("为班级 {class_name} 一键导入「{}」（共 {} 课时）", tpl["title"].as_str().unwrap_or(""), created_ids.len()),
    );
    Json(json!({
        "ok": true,
        "imported_count": created_ids.len(),
        "plan_ids": created_ids,
        "template": tpl,
    }))
    .into_response()
}

#[derive(Deserialize)]
struct SyllabusQuery {
    template_id: Option<String>,
    class_id: Option<String>,
    format: Option<String>,
    token: Option<String>,
}

async fn export_syllabus(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<SyllabusQuery>,
) -> Response {
    if let Err(r) = state.require_role(&headers, q.token.as_deref(), &["teacher", "admin"]) {
        return r;
    }
    let tid = q.template_id.as_deref().unwrap_or("grade_3_4");
    let tpl = get_semester_plan_template(tid)
        .or_else(|| catalog().semester_templates.first());
    let Some(tpl) = tpl else {
        return (StatusCode::NOT_FOUND, "No template").into_response();
    };
    let cls_name = q.class_id.as_deref().and_then(|cid| {
        state.db.with_conn(|c| {
            c.query_row("SELECT name FROM classes WHERE class_id = ?1", params![cid], |r| r.get::<_, String>(0))
                .optional()
                .ok()
                .flatten()
        })
    });
    let cfg = state.db.get_config();
    let lessons: Vec<Value> = tpl["lessons"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .map(|l| {
                    let uid = l["unit_id"].as_str().unwrap_or("");
                    let b = get_unit_bundle(uid);
                    json!({
                        "lesson_no": l["lesson_no"],
                        "title": l["title"],
                        "unit_id": uid,
                        "unit_title": b.and_then(|x| x.pointer("/task/title").and_then(|v| v.as_str())).unwrap_or(uid),
                        "duration_min": b.and_then(|x| x.pointer("/task/meta/duration_min").and_then(|v| v.as_i64())).unwrap_or(40),
                        "curriculum_standards": b.and_then(|x| x.pointer("/task/meta/curriculum_standards")).cloned().unwrap_or(json!([])),
                        "gd_2plus1_grade": b.and_then(|x| x.pointer("/task/meta/gd_2plus1_grade").and_then(|v| v.as_str())).unwrap_or(""),
                        "competition_tags": b.and_then(|x| x.pointer("/task/meta/competition_tags")).cloned().unwrap_or(json!([])),
                        "objectives": b.and_then(|x| x.pointer("/task/meta/objectives")).cloned().unwrap_or(json!([])),
                        "enable_python_view": l["enable_python_view"].as_bool().unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let html = build_semester_syllabus_html(
        &cfg.school_name,
        cls_name.as_deref().unwrap_or(tpl["grade_band"].as_str().unwrap_or("")),
        tpl["title"].as_str().unwrap_or(""),
        tpl["grade_band"].as_str().unwrap_or(""),
        tpl["policy_alignment"].as_str().unwrap_or(""),
        &lessons,
        &Utc::now().format("%Y-%m-%d %H:%M:%S").to_string(),
    );
    if q.format.as_deref() == Some("doc") {
        let mut h = HeaderMap::new();
        h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/msword; charset=utf-8"));
        let fname = format!("syllabus_{}.doc", tpl["template_id"].as_str().unwrap_or("plan"));
        h.insert(header::CONTENT_DISPOSITION, content_disposition_attachment(&fname));
        return (h, format!("\u{FEFF}{html}")).into_response();
    }
    ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response()
}
