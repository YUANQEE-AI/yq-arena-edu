<#
.SYNOPSIS
  YQ Arena OS 具身智能教育实训平台 - Windows 机房系统级策略一键还原脚本
.DESCRIPTION
  安全移除由 apply-lab-policy.ps1 写入的全部系统策略（恢复任务管理器、Win 键、锁屏切换与移除守护任务）。
#>
[CmdletBinding()]
param(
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

Remove-RegValueSafe -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\System" -Name "DisableTaskMgr"
Remove-RegValueSafe -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer" -Name "NoWinKeys"
Remove-RegValueSafe -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\System" -Name "DisableLockWorkstation"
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

Write-Host "策略已还原完成！注销或重启后系统将恢复默认桌面与任务管理器。" -ForegroundColor Green
