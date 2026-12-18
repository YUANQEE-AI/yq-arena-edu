<#
.SYNOPSIS
  YQ Arena OS 具身智能教育实训平台 - Windows 机房系统级策略一键部署脚本（方案 1 + 方案 2）
.DESCRIPTION
  兼容 Windows 10 / 11（PowerShell 5.1+）及机房还原卡母盘制作。
  支持按需组合启用：
    -LockTaskManager       禁用任务管理器（拦截 Ctrl+Shift+Esc 与 Ctrl+Alt+Del 任务管理器）
    -DisableWinKeys        禁用 Windows 徽标快捷键（拦截 Win / Win+D / Win+E / Win+R）
    -DisableLockAndSwitch  禁用锁屏与快速切换用户（适合考试/实训专用终端）
    -InstallWatchdogService 注册开机常驻后台守护代理（学生未打开软件前也可远程拉起/黑屏/关机）
    -EnableShellLauncher   配置 Windows 单应用 Kiosk Shell（仅专业版/教育版/企业版，可选）
    -DryRun                演练模式：仅输出将执行的操作，不修改任何系统注册表或计划任务
#>
[CmdletBinding()]
param(
  [string]$ServerUrl = "__YQ_SERVER_URL__",
  [string]$ClientExePath = "",
  [int]$SeatNo = 0,
  [switch]$LockTaskManager,
  [switch]$DisableWinKeys,
  [switch]$DisableLockAndSwitch,
  [switch]$InstallWatchdogService,
  [switch]$EnableShellLauncher,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

function Test-IsAdministrator {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Resolve-ClientExe {
  param([string]$Explicit)
  if ($Explicit -and (Test-Path $Explicit)) { return $Explicit }
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA "Programs\YQ Arena OS 具身智能教育实训平台\YQ Arena OS 具身智能教育实训平台.exe"),
    (Join-Path $env:ProgramFiles "YQ Arena OS 具身智能教育实训平台\YQ Arena OS 具身智能教育实训平台.exe"),
    "C:\YQArenaOS\YQ Arena OS 具身智能教育实训平台.exe"
  )
  foreach ($c in $candidates) {
    if (Test-Path $c) { return $c }
  }
  return $candidates[0]
}

function Set-RegDwordSafe {
  param(
    [string]$Path,
    [string]$Name,
    [int]$Value
  )
  if ($DryRun) {
    Write-Host "[DRY-RUN] 设置注册表 $Path -> $Name = $Value" -ForegroundColor Cyan
    return
  }
  if (-not (Test-Path $Path)) {
    New-Item -Path $Path -Force | Out-Null
  }
  New-ItemProperty -Path $Path -Name $Name -Value $Value -PropertyType DWord -Force | Out-Null
  Write-Host "[OK] 已设置 $Path\$Name = $Value" -ForegroundColor Green
}

if ($ServerUrl -eq "__YQ_SERVER_URL__" -or [string]::IsNullOrWhiteSpace($ServerUrl)) {
  $ServerUrl = "http://127.0.0.1:8780"
}

if (-not $DryRun -and -not (Test-IsAdministrator)) {
  Write-Error "请右键点击并选择「以管理员身份运行」执行此脚本（或加 -DryRun 参数预览）。"
  exit 1
}

$resolvedClient = Resolve-ClientExe -Explicit $ClientExePath
$backupDir = Join-Path $env:ProgramData "YQArenaOS"
$backupPath = Join-Path $backupDir "lab-policy-backup.json"

Write-Host "============================================================" -ForegroundColor Blue
Write-Host " YQ Arena OS 机房系统级管控策略部署" -ForegroundColor White
Write-Host " 校内服务器：$ServerUrl" -ForegroundColor Gray
Write-Host " 客户端路径：$resolvedClient" -ForegroundColor Gray
if ($DryRun) { Write-Host " 运行模式：DryRun（演练模式，不写入系统配置）" -ForegroundColor Yellow }
Write-Host "============================================================" -ForegroundColor Blue

# 1. 备份当前策略状态，便于一键回滚
$snapshot = @{
  saved_at = (Get-Date).ToString("o")
  server_url = $ServerUrl
  client_exe = $resolvedClient
  task_mgr_hkcu = (Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\System" -Name "DisableTaskMgr" -ErrorAction SilentlyContinue).DisableTaskMgr
  win_keys_hkcu = (Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer" -Name "NoWinKeys" -ErrorAction SilentlyContinue).NoWinKeys
  lock_ws_hkcu  = (Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\System" -Name "DisableLockWorkstation" -ErrorAction SilentlyContinue).DisableLockWorkstation
}

if (-not $DryRun) {
  New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
  if (-not (Test-Path $backupPath)) {
    $snapshot | ConvertTo-Json -Depth 4 | Set-Content -Path $backupPath -Encoding UTF8
    Write-Host "[OK] 已保存策略回滚快照：$backupPath" -ForegroundColor Green
  }
} else {
  Write-Host "[DRY-RUN] 将保存原始策略快照到 $backupPath" -ForegroundColor Cyan
}

# 2. 禁用任务管理器（防学生 Ctrl+Shift+Esc / Ctrl+Alt+Del 强杀客户端）
if ($LockTaskManager) {
  Set-RegDwordSafe -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\System" -Name "DisableTaskMgr" -Value 1
}

# 3. 禁用 Windows 徽标快捷键（拦截 Win / Win+D / Win+E / Win+R）
if ($DisableWinKeys) {
  Set-RegDwordSafe -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer" -Name "NoWinKeys" -Value 1
}

# 4. 可选：禁用锁屏与快速切换用户（适合考试与专机教室）
if ($DisableLockAndSwitch) {
  Set-RegDwordSafe -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\System" -Name "DisableLockWorkstation" -Value 1
  Set-RegDwordSafe -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System" -Name "HideFastUserSwitching" -Value 1
}

# 5. 安装常驻后台守护代理（Windows 计划任务，登录后常驻后台连接校内服务器）
if ($InstallWatchdogService) {
  $clientDir = Split-Path -Parent $resolvedClient
  $watchdogCandidates = @(
    (Join-Path $clientDir "resources\app.asar.unpacked\src\watchdog-agent.cjs"),
    (Join-Path $clientDir "resources\app\src\watchdog-agent.cjs"),
    (Join-Path $PSScriptRoot "..\..\apps\desktop\src\watchdog-agent.cjs")
  )
  $watchdogScript = $watchdogCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $watchdogScript) {
    $watchdogScript = $watchdogCandidates[1]
  }
  $seatArg = if ($SeatNo -gt 0) { " --seat-no=$SeatNo" } else { "" }
  $cmdLine = "`"$watchdogScript`" --agent-mode --server-url=`"$ServerUrl`" --client-exec=`"$resolvedClient`"$seatArg"

  if ($DryRun) {
    Write-Host "[DRY-RUN] 将注册计划任务 YQArenaWatchdog，启动参数：$cmdLine" -ForegroundColor Cyan
  } else {
    $launcherBat = Join-Path $backupDir "start-watchdog-agent.cmd"
    $batContent = "@echo off`r`nset ELECTRON_RUN_AS_NODE=1`r`n`"$resolvedClient`" $cmdLine`r`n"
    [System.IO.File]::WriteAllText($launcherBat, $batContent, [System.Text.Encoding]::ASCII)

    $action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$launcherBat`""
    $trigger = New-ScheduledTaskTrigger -AtLogOn
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
    Register-ScheduledTask -TaskName "YQArenaWatchdog" -Action $action -Trigger $trigger -Settings $settings -Description "YQ Arena OS 教室终端后台系统守护代理" -Force | Out-Null
    Write-Host "[OK] 已注册常驻守护计划任务：YQArenaWatchdog（自动重启保护已启用）" -ForegroundColor Green
  }
}

# 6. 可选：为 Windows 专业版/教育版/企业版输出定制单应用 Kiosk Shell 配置文件
if ($EnableShellLauncher) {
  $xmlTemplate = Join-Path $PSScriptRoot "kiosk-shell-launcher.xml"
  $xmlOut = Join-Path $backupDir "kiosk-shell-launcher-configured.xml"
  if ($DryRun) {
    Write-Host "[DRY-RUN] 将生成定制单应用 Kiosk 配置文件：$xmlOut" -ForegroundColor Cyan
  } elseif (Test-Path $xmlTemplate) {
    $xmlText = (Get-Content -Path $xmlTemplate -Raw -Encoding UTF8).Replace("__YQ_CLIENT_EXE__", $resolvedClient).Replace("__YQ_SERVER_URL__", $ServerUrl)
    [System.IO.File]::WriteAllText($xmlOut, $xmlText, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "[OK] 已生成单应用 Kiosk Shell 模板：$xmlOut（可通过 WMI/MDM 或本地管理员导入）" -ForegroundColor Green
  }
}

Write-Host ""
Write-Host "部署完成！建议注销或重启学生机以使 Explorer 策略完全生效；如需回滚请执行 revert-lab-policy.ps1。" -ForegroundColor Green
