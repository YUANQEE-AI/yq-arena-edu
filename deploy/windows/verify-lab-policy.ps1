<#
.SYNOPSIS
  YQ Arena OS 具身智能教育实训平台 - Windows 机房系统级管控只读合规检验脚本
.DESCRIPTION
  只读检测，绝不修改任何系统配置。用于机房母盘封盘前验收与日常巡检。
  支持 -TargetUser 指定目标学生账户（如 Student），并同时检查 HKLM HideFastUserSwitching。
#>
[CmdletBinding()]
param(
  [string]$ServerUrl = "__YQ_SERVER_URL__",
  [string]$TargetUser = "",
  [switch]$Strict
)

$ErrorActionPreference = "Continue"
if ($ServerUrl -eq "__YQ_SERVER_URL__" -or [string]::IsNullOrWhiteSpace($ServerUrl)) {
  $ServerUrl = "http://127.0.0.1:8780"
}

function Test-IsAdministrator {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Read-Dword {
  param([string]$Path, [string]$Name)
  $item = Get-ItemProperty -Path $Path -Name $Name -ErrorAction SilentlyContinue
  if ($null -eq $item) { return $null }
  return $item.$Name
}

$userHiveRoot = "HKCU:"
$tempHiveMountName = $null
$skipUserPolicies = $false
$targetUserFailed = $false
$resolvedProfilePath = $null
$unloadFailed = $false
$targetUserDesc = "当前登录账户 (HKCU)"

$taskMgr = $null
$winKeys = $null
$lockWs  = $null
$autoRun = $null

try {
  if (-not [string]::IsNullOrWhiteSpace($TargetUser)) {
    try {
      $ntAccount = New-Object System.Security.Principal.NTAccount($TargetUser)
      $sid = $ntAccount.Translate([System.Security.Principal.SecurityIdentifier]).Value
      $targetUserDesc = "$TargetUser ($sid)"
      $profilePath = (Get-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid" -Name "ProfileImagePath" -ErrorAction SilentlyContinue).ProfileImagePath
      $resolvedProfilePath = $profilePath
      $loadedHive = "Registry::HKEY_USERS\$sid"
      if (Test-Path $loadedHive) {
        $userHiveRoot = $loadedHive
      } else {
        $ntUserDat = if ($profilePath) { Join-Path $profilePath "NTUSER.DAT" } else { "" }
        if ($ntUserDat -and (Test-Path $ntUserDat) -and (Test-IsAdministrator)) {
          $mountTarget = "HKU\YQArenaVerifyUser"
          & reg.exe load $mountTarget $ntUserDat | Out-Null
          if ($LASTEXITCODE -eq 0) {
            $tempHiveMountName = $mountTarget
            $userHiveRoot = "Registry::HKEY_USERS\YQArenaVerifyUser"
          } else {
            Write-Warning "无法挂载目标用户配置单元 $ntUserDat（退出码 $LASTEXITCODE），跳过用户级策略检查（绝不回退读取管理员 HKCU）。"
            $skipUserPolicies = $true
            $targetUserFailed = $true
            $userHiveRoot = $null
          }
        } else {
          Write-Warning "目标用户 $TargetUser（$sid）配置单元未加载（需以管理员身份运行或先登录该账号一次），跳过用户级策略检查（绝不回退读取管理员 HKCU）。"
          $skipUserPolicies = $true
          $targetUserFailed = $true
          $userHiveRoot = $null
        }
      }
    } catch {
      Write-Warning "无法解析目标学生账号 '$TargetUser'：$($_.Exception.Message)，跳过用户级策略检查。"
      $skipUserPolicies = $true
      $targetUserFailed = $true
      $userHiveRoot = $null
    }
  }

  if (-not $skipUserPolicies -and $userHiveRoot) {
    $taskMgr = (Read-Dword "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Policies\System" "DisableTaskMgr") -eq 1
    $winKeys = (Read-Dword "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer" "NoWinKeys") -eq 1
    $lockWs  = (Read-Dword "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Policies\System" "DisableLockWorkstation") -eq 1
    $autoRun = (Get-ItemProperty -Path "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Run" -Name "YQArenaOSEduStudent" -ErrorAction SilentlyContinue).YQArenaOSEduStudent
  }
} finally {
  if ($tempHiveMountName) {
    $unloaded = $false
    for ($attempt = 1; $attempt -le 3; $attempt++) {
      [System.GC]::Collect()
      [System.GC]::WaitForPendingFinalizers()
      [System.GC]::Collect()
      & reg.exe unload $tempHiveMountName | Out-Null
      if ($LASTEXITCODE -eq 0) {
        $unloaded = $true
        break
      }
      Start-Sleep -Milliseconds 300
    }
    if (-not $unloaded) {
      $unloadFailed = $true
      Write-Host "[ERROR] 卸载临时用户配置单元 $tempHiveMountName 失败（退出码 $LASTEXITCODE）！请手动执行 reg.exe unload $tempHiveMountName。" -ForegroundColor Red
    }
  }
}

$hideFastSwitch = (Read-Dword "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System" "HideFastUserSwitching") -eq 1
$watchdogTask = Get-ScheduledTask -TaskName "YQArenaWatchdog" -ErrorAction SilentlyContinue

$guardCandidates = New-Object System.Collections.Generic.List[string]
$guardCandidates.Add((Join-Path $PSScriptRoot "..\..\apps\desktop-tauri\src-tauri\resources\native\yq-system-guard.exe"))
if ($resolvedProfilePath) {
  $guardCandidates.Add((Join-Path $resolvedProfilePath "AppData\Local\YQ Arena 学生端\resources\native\yq-system-guard.exe"))
  $guardCandidates.Add((Join-Path $resolvedProfilePath "AppData\Local\YQ Arena 教师端\resources\native\yq-system-guard.exe"))
}
$guardCandidates.Add((Join-Path $env:ProgramFiles "YQ Arena 学生端\resources\native\yq-system-guard.exe"))
$guardCandidates.Add((Join-Path $env:LOCALAPPDATA "YQ Arena 学生端\resources\native\yq-system-guard.exe"))
$guardCandidates.Add((Join-Path $env:ProgramFiles "YQ Arena 教师端\resources\native\yq-system-guard.exe"))
$guardCandidates.Add((Join-Path $env:LOCALAPPDATA "YQ Arena 教师端\resources\native\yq-system-guard.exe"))
$guardCandidates.Add((Join-Path $env:ProgramFiles "YQ Arena 具身智能教育实训平台\resources\native\yq-system-guard.exe"))
$guardCandidates.Add((Join-Path $env:LOCALAPPDATA "YQ Arena 具身智能教育实训平台\resources\native\yq-system-guard.exe"))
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

function Format-UserPolicyStatus {
  param($Value, [string]$EnabledLabel = "已启用", [string]$DisabledLabel = "未启用")
  if ($skipUserPolicies) { return "未检出（目标用户配置单元未加载）" }
  if ($Value) { return $EnabledLabel }
  return $DisabledLabel
}

Write-Host "============================================================" -ForegroundColor Blue
Write-Host " YQ Arena OS 机房系统级管控只读巡检报告" -ForegroundColor White
Write-Host " 检查账户：$targetUserDesc" -ForegroundColor Gray
Write-Host "============================================================" -ForegroundColor Blue
Write-Host (" [1] Win32 底层键鼠/黑屏守护助手         : " + $(if ($guardExe) { "已就绪 ($guardExe)" } else { "未找到（需先安装桌面端或执行 desktop:build-guard）" }))
Write-Host (" [2] 客户端开机自启动 (User Run)         : " + (Format-UserPolicyStatus -Value $autoRun))
Write-Host (" [3] 常驻后台守护任务 (Watchdog)         : " + $(if ($watchdogTask) { "已注册 ($($watchdogTask.State))" } else { "未注册" }))
Write-Host (" [4] 禁用任务管理器 (DisableTaskMgr)     : " + (Format-UserPolicyStatus -Value $taskMgr -EnabledLabel "已启用（拦截 Ctrl+Shift+Esc）"))
Write-Host (" [5] 禁用 Win 徽标键 (NoWinKeys)         : " + (Format-UserPolicyStatus -Value $winKeys -EnabledLabel "已启用（拦截 Win+D/E/R）"))
Write-Host (" [6] 禁用锁屏 (DisableLockWorkstation)   : " + (Format-UserPolicyStatus -Value $lockWs))
Write-Host (" [7] 禁快速切换用户 (HideFastUserSwitching): " + $(if ($hideFastSwitch) { "已启用 (HKLM)" } else { "未启用 (HKLM)" }))
Write-Host (" [8] 校内服务器连通性                    : " + $(if ($serverReachable) { "正常 ($ServerUrl · v$serverVersion)" } else { "不可达 ($ServerUrl)" }))
Write-Host "============================================================" -ForegroundColor Blue

if ($unloadFailed -or $targetUserFailed) {
  exit 1
}
if ($Strict -and (-not $guardExe -or -not $serverReachable -or -not $taskMgr -or -not $winKeys -or -not $watchdogTask)) {
  Write-Host "[FAIL] 严格验收未通过：请核对上方未就绪项后再封盘。" -ForegroundColor Red
  exit 1
}
