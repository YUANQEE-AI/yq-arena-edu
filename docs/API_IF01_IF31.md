# 接口清单映射表（附录 D · IF-01 ~ IF-31）

所有接口均监听于校内预装服务器局域网地址（默认 `:8780`），管理与教师接口采用 `Authorization: Bearer <HMAC-SHA256 Token>` 鉴权。

| 编号 | 逻辑接口 | 协议与路径 | 鉴权角色 | 说明 |
|---|---|---|---|---|
| **IF-01** | 服务发现 | `UDP :41234` (`YQ_ARENA_DISCOVER`) + `GET /api/v1/discovery` | 公开 | 返回服务器地址、序列号、版本、设置状态与当前课堂 |
| **IF-02** | 机位识别 | `POST /api/v1/seats/identify` | 公开 | 按 MAC 地址返回已登记座位号与本座学生预览 |
| **IF-03** | 教师登录 | `POST /api/v1/auth/login` · `POST /api/v1/auth/change-password` | 教师/管理员 | scrypt 校验，连错 5 次锁定 5 分钟（`E107`） |
| **IF-04** | 学生进入课堂 | `POST /api/v1/student/join` · `POST /api/v1/student/leave` | 学生 | 支持机位自动/4 位班级码；执行 `E102`/`E103`/`E104`/`E105`/`E106`/`E109` |
| **IF-05** | 课堂事件推送 | `WS /ws?role=student&session_id=...&seat_no=...` | 学生 | 推送开课、下发、暂停/恢复、复位、清空、下课、退回、求助熄灯 |
| **IF-06** | 运行记录上报 | `POST /api/v1/student/runs` | 学生 | 按 `run_id` 幂等写入，重试不重复庆祝。交卷后可补传交卷前的运行 |
| **IF-07** | 保存、交卷与测验 | `POST /api/v1/student/works` · `POST /api/v1/student/quiz` | 学生 | 支持自动保存和离线补传。交卷后锁定程序，可在课内答题，全部正确后点亮徽章 |
| **IF-08** | 求助 | `POST /api/v1/student/help` | 学生 | 一键亮灯/再次点击取消，实时推送教师看板 |
| **IF-09** | 看板数据推送 | `WS /ws?role=teacher` + `GET /api/v1/sessions/active` | 教师 | 推送座位状态、真实成绩和求助队列。无进行中课堂时查询 `last_collection` |
| **IF-10** | 投屏重放 | `GET /api/v1/sessions/:sessionId/replay` | 教师 | 返回任务描述、程序与运行记录（客户端本地确定性 3D 重放，无视频流） |
| **IF-11** | 课程库目录与单元 | `GET /api/v1/curriculum/catalog` · `GET /api/v1/curriculum/check-scene-switch` | 教师/管理员 | 多维筛选；未授权包只返回名称与简介（`可另购`） |
| **IF-12** | 课堂计划 | `GET/POST /api/v1/lesson-plans` · `POST /api/v1/lesson-plans/:id/copy` | 教师 | 校验最多 2 单元、难度档参数上限、参数范围与定制场景点位 |
| **IF-13** | 班级/花名册/座次表 | `/api/v1/classes`, `/roster`, `/roster/template`, `/roster/import`, `/seating`, `/students` | 教师/管理员 | 支持 `.xlsx` 导入逐行 `E110` 报错、归档生成快照、1–2 人排座、只显示学号 |
| **IF-14** | 评价与学习档案 | `GET /api/v1/portfolios/:studentNo` · `POST /api/v1/evaluations` | 教师 | 按学号汇总学期档案，含最近作品 `latest_work`。保存时核对班级、学号与量规 |
| **IF-15** | 导出 | `GET /api/v1/exports/grades?format=xlsx\|csv` · `GET /api/v1/exports/portfolio/:studentNo` | 教师 | 导出 Excel、UTF-8 BOM CSV 与一页式可打印 PDF 档案 |
| **IF-16** | 授权与包导入 | `POST /api/v1/admin/license/import` · `POST /api/v1/admin/packs/import` | 管理员 | Ed25519 验签、序列号校验（`E401`）、服务期（`E403`）、版本（`E302`）、失败回滚（`E404`） |
| **IF-17** | 备份与恢复 | `GET/POST /api/v1/admin/backups` · `/download` · `/restore` · `/master-key/export` | 管理员 | AES-256-GCM `.yqbak` 加密备份、30 天滚动保留、主密钥导出 |
| **IF-18** | 诊断包 | `GET /api/v1/admin/diagnostics` | 管理员 | 一键下载脱敏 `.zip`（反向清除全部学生姓名、学号与作品） |
| **IF-19** | 课堂控制 | `POST /api/v1/sessions/start` · `POST /api/v1/sessions/:id/control` | 教师 | 开课、下发、暂停/恢复、复位、清空（二次确认+自动快照）、下课自动提交、临时调座/缺勤 |
| **IF-20** | 管理员登录与首次设置 | `POST /api/v1/admin/setup-wizard` | 管理员 | 一次性初始密码验证、学校/场地/网络配置与授权导入 |
| **IF-21** | 机位登记 | `GET/PUT /api/v1/admin/seats` · `GET /api/v1/admin/seats/export` | 管理员 | MAC 地址与座位号绑定、批量登记、CSV 导出 |
| **IF-22** | 教师账号管理 | `GET/POST /api/v1/admin/teachers` · `PATCH /api/v1/admin/teachers/:uid` | 管理员 | 创建/停用/启用/重置密码，严格校验授权账号数（`E108`） |
| **IF-23** | 授权状态与席位占用 | `GET /api/v1/license/status` | 教师/管理员 | 返回授权详情、在线座位数、年度服务到期状态 |
| **IF-24** | 远程支持开关 | `POST /api/v1/admin/remote-support` · `GET /api/v1/admin/logs` | 管理员 | 临时开启/关闭（含时限与事由留痕，参照个保法第 21 条） |
| **IF-25** | 客户端版本与安装包 | `GET /api/v1/client/version` | 公开 | 校验学生机版本是否与服务器一致（`E501`）并返回静默安装命令 |
| **IF-26** | 资源分发 | `GET /api/v1/resources/manifest` · `GET /api/v1/resources/units/:unitId` | 公开/教师 | 课前校验哈希与按需拉取场景、单元、预训练回放资源 |
| **IF-27** | 过程记录查询 | `GET /api/v1/records` | **仅教师** | 按 `SV-11` 禁止管理员调用（返回 HTTP 403） |
| **IF-28** | 求助处理与作品退回 | `POST /api/v1/sessions/:id/help/:seatNo/resolve` · `/works/:seatNo/return` | 教师 | 仅能退回当前课堂当前单元的已提交作品。支持 `expected_saved_at` 与 `revision_note`，成功后同步关闭求助 |
| **IF-29** | 指标导出 | `GET /api/v1/admin/metrics?download=1` | 管理员 | 导出第十一章全部指标（严格去除姓名与学号） |
| **IF-30** | 按学生删除 | `DELETE /api/v1/admin/students/:studentNo` · `GET /api/v1/admin/students/search` | 管理员 | 级联清除该生花名册、座次、作品、运行、求助、评价与档案（保护同桌记录） |
| **IF-31** | 训练任务队列（预留） | `POST /api/v1/training/jobs` | 二期预留 | 校验 `TrainingJobRequestSchema`，一期返回 `501 PHASE2_RESERVED` |

## 课堂记录与补传

- 写入作品、运行记录和测验时须携带入座后签发的 `claim_token`。重连时的 `session_state_sync` 包含当前单元、该座位的作品状态和版本时间、修改建议及求助状态。教师可在退回时填写最多 160 字的座位建议，重交或清空后清除。
- `status = submitted` 代表收到了作品。仅有 `best_outcome = completed` 的座位计入当前单元的达标人数。`best_auto_score` 优先取成功运行中的最高分，没有运行记录时为空。
- 下课时自动收取草稿及已退回作品、结束待处理求助、保留当堂座次。保留有效座位凭据的客户端可在下课后 24 小时内补传。作品时间允许 120 秒时钟偏差，至多用一份更新的课内草稿替换自动收取版，手动交卷后不能补写覆盖。
- 教师查询 `GET /api/v1/sessions/active` 时，若 `session` 为空，可查看 `last_collection` 中的单元、座位和作品。收取记录按 `synced_after_end`、`auto_submitted`、主动提交的顺序归类。普通班按当堂排座核对未收作品，研学批次仅统计实际收到的作品。
- 教师按 `session_id`、`seat_no`、`unit_id` 和可选的 `run_id` 读取历史回放。回放沿用当时的课堂配置，查看作品时的试播不写入运行记录。
