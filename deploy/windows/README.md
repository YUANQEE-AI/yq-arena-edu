# YQ Arena OS Windows 机房系统级管控与母盘部署手册（方案 1 + 方案 2）

本工具包与 `YQ Arena OS` Windows 桌面客户端配套使用，实现**双层系统级防脱离与多机位集控**，兼顾教学控制强度、零杀软误报与机房还原卡兼容性。

## 一、双层管控架构说明

| 管控层 | 负责组件 | 核心能力 |
| :--- | :--- | :--- |
| **第 1 层：客户端内置系统护航** | `YQ Arena 学生端`（Tauri 2）+ `yq-system-guard.exe` + 内置守护进程 | 教师端一键触发：Kiosk 置顶防脱离、Win32 低级键鼠钩子（拦截 `Win` / `Alt+Tab` / `Alt+Esc` / `Alt+F4` / `Ctrl+Esc` / `Ctrl+Shift+Esc`）、多显示器肃静黑屏、锁定键鼠、防强杀重启自动续锁、远程 10 秒倒计时重启/关机与取消。 |
| **第 2 层：Windows 原生机房策略** | `apply-lab-policy.ps1` / `kiosk-shell-launcher.xml` | 禁用系统任务管理器（阻断 `Ctrl+Alt+Del` 杀进程）、系统层禁用 `Win` 徽标键、注册开机自动拉起与崩溃自重启计划任务（`YQArenaWatchdog`，支持 `-TargetUser` 指定学生账号），可选 Windows 教育版/企业版单应用 Kiosk Shell。 |

> **教师现场应急解锁通道**：任何锁定、黑屏或键鼠锁定状态下，在学生机按下 **`Ctrl + Shift + Alt + U`** 即可立即解除本机全部系统钩子与黑屏遮罩。

---

## 二、机房还原卡母盘制作标准流程（推荐）

适用于冰点还原（Deep Freeze）、联想硬盘保护卡、噢易同传等机房环境：

1. **开放保护**：在母盘学生机重启并临时关闭硬盘还原保护。
2. **静默安装学生端**，启动后自动发现或手动填写教师主机的局域网地址。
   ```powershell
   & '.\YQ Arena 学生端_2.0.0_x64-setup.exe' /S
   ```
3. **右键以管理员身份运行 `1-管理员右键运行-启用系统策略.cmd`**，或在管理员 PowerShell 中自定义参数执行：
   ```powershell
   .\apply-lab-policy.ps1 -ServerUrl "__YQ_SERVER_URL__" -LockTaskManager -DisableWinKeys -InstallWatchdogService
   ```
   - 如需预览而不修改系统，先附加 `-DryRun` 参数演练。
   - 如为 Windows 10/11 教育版或企业版且希望彻底隐藏桌面，可附加 `-EnableShellLauncher` 生成 `kiosk-shell-launcher-configured.xml`。
4. **验收自检**：运行 `2-管理员右键运行-检验机房状态.cmd`（只读脚本，多账户机房加 `-TargetUser Student`，自动化封盘可加 `-Strict`），确认 8 项检查均通过，尤其确认校内服务器连通性正常。
5. **同传与封盘**：网络同传至全机房 45 台学生机，并在还原卡中重新开启保护。

---

## 三、日常维护与一键还原

- **临时维护或撤销策略**：管理员账户登录后运行 `3-管理员右键运行-一键还原策略.cmd`（或 `.\revert-lab-policy.ps1`），注销/重启后立即恢复任务管理器、Win 键与默认桌面。
- **教师端对应操作入口**：
  - 全班控制条：`防脱离锁屏` / `肃静黑屏` / `锁定键鼠` / `更多 -> 远程拉起学生客户端 · 全班定时重启 · 全班定时关机 · 取消定时重启/关机`；
  - 单座精准控制条：选中任意座位可查看终端护航级别（`系统级护航` / `守护在线` / `网页端`），并单独执行锁定、黑屏、锁键鼠、唤回、拉起客户端或远程重启。
