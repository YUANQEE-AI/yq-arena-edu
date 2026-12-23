<#
.SYNOPSIS
  YQ Arena OS 具身智能教育实训平台 - Windows 机房系统级管控只读合规检验脚本
.DESCRIPTION
  只读检测，绝不修改任何系统配置。用于机房母盘封盘前验收与日常巡检。
#>
[CmdletBinding()]
param(
  [string]$ServerUrl = "__YQ_SERVER_URL__"
)

$ErrorActionPreference = "Continue"
if ($ServerUrl -eq "__YQ_SERVER_URL__" -or [string]::IsNullOrWhiteSpace($ServerUrl)) {
  $ServerUrl = "http://127.0.0.1:8780"
}

function Read-Dword {
  param([string]$Path, [string]$Name)
  $item = Get-ItemProperty -Path $Path -Name $Name -ErrorAction SilentlyContinue
  if ($null -eq $item) { return $null }
  return $item.$Name
}

$taskMgr = (Read-Dword "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\System" "DisableTaskMgr") -eq 1
$winKeys = (Read-Dword "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer" "NoWinKeys") -eq 1
$lockWs  = (Read-Dword "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\System" "DisableLockWorkstation") -eq 1
$autoRun = (Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name "YQArenaOSEduStudent" -ErrorAction SilentlyContinue).YQArenaOSEduStudent
$watchdogTask = Get-ScheduledTask -TaskName "YQArenaWatchdog" -ErrorAction SilentlyContinue

$guardCandidates = @(
  (Join-Path $PSScriptRoot "..\..\apps\desktop-tauri\src-tauri\resources\native\yq-system-guard.exe"),
  (Join-Path $env:LOCALAPPDATA "YQ Arena 学生端\resources\native\yq-system-guard.exe"),
  (Join-Path $env:ProgramFiles "YQ Arena 学生端\resources\native\yq-system-guard.exe"),
  (Join-Path $env:LOCALAPPDATA "YQ Arena 教师端\resources\native\yq-system-guard.exe"),
  (Join-Path $env:ProgramFiles "YQ Arena 教师端\resources\native\yq-system-guard.exe"),
  (Join-Path $env:LOCALAPPDATA "YQ Arena 具身智能教育实训平台\resources\native\yq-system-guard.exe"),
  (Join-Path $env:ProgramFiles "YQ Arena 具身智能教育实训平台\resources\native\yq-system-guard.exe")
)
$guardExe = $guardCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

$serverReachable = $false
$serverVersion = ""
try {
  $resp = Invoke-RestMethod -Uri "$ServerUrl/api/v1/discovery" -TimeoutSec 3
  if ($resp -and $resp.ok) {
    $serverReachable = $true
    $serverVersion = [string]$resp.server_version
  }
} catch {
  $serverReachable = $false
}

Write-Host "============================================================" -ForegroundColor Blue
Write-Host " YQ Arena OS 机房系统级管控只读巡检报告" -ForegroundColor White
Write-Host "============================================================" -ForegroundColor Blue
Write-Host (" [1] Win32 底层键鼠/黑屏守护助手 : " + $(if ($guardExe) { "已就绪 ($guardExe)" } else { "未找到（需先安装桌面端或执行 desktop:build-guard）" }))
Write-Host (" [2] 客户端开机自启动 (HKCU Run)  : " + $(if ($autoRun) { "已启用" } else { "未启用" }))
Write-Host (" [3] 常驻后台守护任务 (Watchdog)  : " + $(if ($watchdogTask) { "已注册 ($($watchdogTask.State))" } else { "未注册" }))
Write-Host (" [4] 禁用任务管理器 (DisableTaskMgr): " + $(if ($taskMgr) { "已启用（拦截 Ctrl+Shift+Esc）" } else { "未启用" }))
Write-Host (" [5] 禁用 Win 徽标键 (NoWinKeys)   : " + $(if ($winKeys) { "已启用（拦截 Win+D/E/R）" } else { "未启用" }))
Write-Host (" [6] 禁用锁屏切换 (DisableLock)   : " + $(if ($lockWs) { "已启用" } else { "未启用" }))
Write-Host (" [7] 校内服务器连通性             : " + $(if ($serverReachable) { "正常 ($ServerUrl · v$serverVersion)" } else { "不可达 ($ServerUrl)" }))
Write-Host "============================================================" -ForegroundColor Blue
