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

if (-not $DryRun -and -not (Test-IsAdministrator)) {
  Write-Error "请以管理员身份运行此脚本（或加 -DryRun 参数预览）。"
  exit 1
}

Write-Host "正在还原 YQ Arena OS Windows 机房系统策略..." -ForegroundColor Blue

$userHiveRoot = "HKCU:"
$tempHiveMountName = $null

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
          $tempHiveMountName = "HKU\YQArenaTargetUser"
          & reg.exe load $tempHiveMountName $ntUserDat | Out-Null
          if ($LASTEXITCODE -ne 0) {
            throw "挂载用户注册表配置单元失败：$ntUserDat"
          }
          $userHiveRoot = "Registry::HKEY_USERS\YQArenaTargetUser"
        }
      }
    }
  }

  Remove-RegValueSafe -Path "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Policies\System" -Name "DisableTaskMgr"
  Remove-RegValueSafe -Path "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer" -Name "NoWinKeys"
  Remove-RegValueSafe -Path "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Policies\System" -Name "DisableLockWorkstation"
  Remove-RegValueSafe -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System" -Name "HideFastUserSwitching"

  if ($DryRun) {
    Write-Host "[DRY-RUN] 将注销计划任务 YQArenaWatchdog（若存在）" -ForegroundColor Cyan
  } else {
    $existingTask = Get-ScheduledTask -TaskName "YQArenaWatchdog" -ErrorAction SilentlyContinue
    if ($existingTask) {
      Stop-ScheduledTask -TaskName "YQArenaWatchdog" -ErrorAction SilentlyContinue
      Unregister-ScheduledTask -TaskName "YQArenaWatchdog" -Confirm:$false
      Write-Host "[OK] 已移除后台守护计划任务 YQArenaWatchdog" -ForegroundColor Green
    }
  }
} finally {
  if ($tempHiveMountName) {
    [System.GC]::Collect()
    [System.GC]::WaitForPendingFinalizers()
    & reg.exe unload $tempHiveMountName | Out-Null
  }
}

Write-Host "策略已还原完成！注销或重启后系统将恢复默认桌面与任务管理器。" -ForegroundColor Green
