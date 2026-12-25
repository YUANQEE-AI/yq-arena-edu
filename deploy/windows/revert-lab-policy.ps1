<#
.SYNOPSIS
  YQ Arena OS 具身智能教育实训平台 - Windows 机房系统级策略一键还原脚本
.DESCRIPTION
  安全移除由 apply-lab-policy.ps1 写入的全部系统策略（恢复任务管理器、Win 键、锁屏切换与移除守护任务）。
#>
[CmdletBinding()]
param(
  [string]$TargetUser = "",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

function Test-IsAdministrator {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Remove-RegValueSafe {
  param([string]$Path, [string]$Name)
  if ($DryRun) {
    Write-Host "[DRY-RUN] 清理注册表值 $Path\$Name" -ForegroundColor Cyan
    return
  }
  if (Test-Path $Path) {
    $prop = Get-ItemProperty -Path $Path -Name $Name -ErrorAction SilentlyContinue
    if ($null -ne $prop) {
      Remove-ItemProperty -Path $Path -Name $Name -Force
      Write-Host "[OK] 已恢复 $Path\$Name" -ForegroundColor Green
    }
  }
}

function Restore-OrRemoveRegDword {
  param([string]$Path, [string]$Name, $OriginalValue)
  if ($null -ne $OriginalValue) {
    if ($DryRun) {
      Write-Host "[DRY-RUN] 恢复原始注册表值 $Path\$Name = $OriginalValue" -ForegroundColor Cyan
      return
    }
    if (-not (Test-Path $Path)) {
      New-Item -Path $Path -Force | Out-Null
    }
    New-ItemProperty -Path $Path -Name $Name -Value ([int]$OriginalValue) -PropertyType DWord -Force | Out-Null
    Write-Host "[OK] 已还原原始值 $Path\$Name = $OriginalValue" -ForegroundColor Green
  } else {
    Remove-RegValueSafe -Path $Path -Name $Name
  }
}

$backupPath = Join-Path (Join-Path $env:ProgramData "YQArenaOS") "lab-policy-backup.json"
$savedBackup = $null
if (Test-Path $backupPath) {
  try {
    $savedBackup = Get-Content -Path $backupPath -Raw -Encoding UTF8 | ConvertFrom-Json
  } catch {
    $savedBackup = $null
  }
}

if (-not $DryRun -and -not (Test-IsAdministrator)) {
  Write-Error "请以管理员身份运行此脚本（或加 -DryRun 参数预览）。"
  exit 1
}

Write-Host "正在还原 YQ Arena OS Windows 机房系统策略..." -ForegroundColor Blue

$userHiveRoot = "HKCU:"
$tempHiveMountName = $null
$skipUserPolicies = $false
$unloadFailed = $false

try {
  if (-not [string]::IsNullOrWhiteSpace($TargetUser)) {
    $ntAccount = New-Object System.Security.Principal.NTAccount($TargetUser)
    $sid = $ntAccount.Translate([System.Security.Principal.SecurityIdentifier]).Value
    $loadedHive = "Registry::HKEY_USERS\$sid"
    if (Test-Path $loadedHive) {
      $userHiveRoot = $loadedHive
    } else {
      $profilePath = (Get-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid" -Name "ProfileImagePath" -ErrorAction SilentlyContinue).ProfileImagePath
      $ntUserDat = if ($profilePath) { Join-Path $profilePath "NTUSER.DAT" } else { "" }
      if ($ntUserDat -and (Test-Path $ntUserDat)) {
        if ($DryRun) {
          Write-Host "[DRY-RUN] 将临时挂载目标用户配置单元 $ntUserDat 以清理策略" -ForegroundColor Cyan
          $userHiveRoot = "Registry::HKEY_USERS\YQArenaTargetUser"
        } else {
          $mountTarget = "HKU\YQArenaTargetUser"
          & reg.exe load $mountTarget $ntUserDat | Out-Null
          if ($LASTEXITCODE -ne 0) {
            throw "挂载用户注册表配置单元失败（退出码 $LASTEXITCODE）：$ntUserDat"
          }
          $tempHiveMountName = $mountTarget
          $userHiveRoot = "Registry::HKEY_USERS\YQArenaTargetUser"
        }
      } else {
        Write-Warning "目标用户 $TargetUser（$sid）未加载且不存在本地配置文件（NTUSER.DAT），严禁回退修改管理员 HKCU；将仅清理系统级策略与计划任务。"
        $skipUserPolicies = $true
        $userHiveRoot = $null
      }
    }
  }

  $backupMatchesUser = $savedBackup -and ([string]$savedBackup.target_user -eq [string]$TargetUser)
  if (-not $skipUserPolicies -and $userHiveRoot) {
    Restore-OrRemoveRegDword -Path "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Policies\System" -Name "DisableTaskMgr" -OriginalValue $(if ($backupMatchesUser) { $savedBackup.task_mgr_hkcu } else { $null })
    Restore-OrRemoveRegDword -Path "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer" -Name "NoWinKeys" -OriginalValue $(if ($backupMatchesUser) { $savedBackup.win_keys_hkcu } else { $null })
    Restore-OrRemoveRegDword -Path "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Policies\System" -Name "DisableLockWorkstation" -OriginalValue $(if ($backupMatchesUser) { $savedBackup.lock_ws_hkcu } else { $null })
  }
  Restore-OrRemoveRegDword -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System" -Name "HideFastUserSwitching" -OriginalValue $(if ($savedBackup) { $savedBackup.hide_fast_switch_hklm } else { $null })

  if ($DryRun) {
    Write-Host "[DRY-RUN] 将注销计划任务 YQArenaWatchdog（若存在）并清理回滚快照 $backupPath" -ForegroundColor Cyan
  } else {
    $existingTask = Get-ScheduledTask -TaskName "YQArenaWatchdog" -ErrorAction SilentlyContinue
    if ($existingTask) {
      Stop-ScheduledTask -TaskName "YQArenaWatchdog" -ErrorAction SilentlyContinue
      Unregister-ScheduledTask -TaskName "YQArenaWatchdog" -Confirm:$false
      Write-Host "[OK] 已移除后台守护计划任务 YQArenaWatchdog" -ForegroundColor Green
    }
    if (Test-Path $backupPath) {
      Remove-Item -Path $backupPath -Force -ErrorAction SilentlyContinue
    }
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
      Write-Host "[ERROR] 卸载临时用户配置单元 $tempHiveMountName 失败（退出码 $LASTEXITCODE）！请关闭占用句柄并手动执行 reg.exe unload $tempHiveMountName，否则目标学生下次登录可能进入临时配置文件。" -ForegroundColor Red
    }
  }
}

if ($unloadFailed) {
  exit 1
}

Write-Host "策略已还原完成！注销或重启后系统将恢复默认桌面与任务管理器。" -ForegroundColor Green
