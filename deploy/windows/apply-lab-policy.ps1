<#
.SYNOPSIS
  YQ Arena OS 具身智能教育实训平台 - Windows 机房系统级策略一键部署脚本（方案 1 + 方案 2）
.DESCRIPTION
  兼容 Windows 10 / 11（PowerShell 5.1+）及机房还原卡母盘制作。
  支持按需组合启用：
    -TargetUser            指定目标学生账号（如 Student），避免提权运行时策略错写到管理员 HKCU 配置单元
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
  [string]$TargetUser = "",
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

function Escape-XmlAttributeValue {
  param([string]$Value)
  if ($null -eq $Value) { return "" }
  return [System.Security.SecurityElement]::Escape($Value)
}

function Resolve-TargetUserInfo {
  param([string]$UserName)
  if ([string]::IsNullOrWhiteSpace($UserName)) { return $null }
  $ntAccount = New-Object System.Security.Principal.NTAccount($UserName)
  $sid = $ntAccount.Translate([System.Security.Principal.SecurityIdentifier]).Value
  $profileKey = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid"
  $profilePath = (Get-ItemProperty -Path $profileKey -Name "ProfileImagePath" -ErrorAction SilentlyContinue).ProfileImagePath
  return @{
    UserName    = $UserName
    Sid         = $sid
    ProfilePath = $profilePath
  }
}

function Resolve-ClientExe {
  param(
    [string]$Explicit,
    [hashtable]$TargetInfo
  )
  if ($Explicit -and (Test-Path $Explicit)) { return $Explicit }
  $candidates = New-Object System.Collections.Generic.List[string]
  # 优先检测全机共享目录（多用户机房/标准学生账户均可访问）
  $candidates.Add((Join-Path $env:ProgramFiles "YQ Arena 学生端\yq-arena-student.exe"))
  $candidates.Add("C:\YQArenaOS\yq-arena-student.exe")
  if ($TargetInfo -and $TargetInfo.ProfilePath) {
    $candidates.Add((Join-Path $TargetInfo.ProfilePath "AppData\Local\YQ Arena 学生端\yq-arena-student.exe"))
  }
  $candidates.Add((Join-Path $env:LOCALAPPDATA "YQ Arena 学生端\yq-arena-student.exe"))
  foreach ($c in $candidates) {
    if (Test-Path $c) { return $c }
  }
  return $null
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

$targetInfo = $null
if (-not [string]::IsNullOrWhiteSpace($TargetUser)) {
  try {
    $targetInfo = Resolve-TargetUserInfo -UserName $TargetUser
  } catch {
    Write-Error "无法解析目标学生账号 '$TargetUser'，请确认该本地或域用户已存在：$($_.Exception.Message)"
    exit 1
  }
}

$resolvedClient = Resolve-ClientExe -Explicit $ClientExePath -TargetInfo $targetInfo
if (-not $resolvedClient) {
  $fallbackPath = Join-Path $env:ProgramFiles "YQ Arena 学生端\yq-arena-student.exe"
  if (($InstallWatchdogService -or $EnableShellLauncher) -and -not $DryRun) {
    Write-Error "未找到学生端可执行文件（yq-arena-student.exe），请先安装学生端或通过 -ClientExePath 指定完整路径。"
    exit 1
  }
  $resolvedClient = $fallbackPath
}
$backupDir = Join-Path $env:ProgramData "YQArenaOS"
$backupPath = Join-Path $backupDir "lab-policy-backup.json"

Write-Host "============================================================" -ForegroundColor Blue
Write-Host " YQ Arena OS 机房系统级管控策略部署" -ForegroundColor White
Write-Host " 校内服务器：$ServerUrl" -ForegroundColor Gray
Write-Host " 客户端路径：$resolvedClient" -ForegroundColor Gray
if ($targetInfo) {
  Write-Host " 目标学生账户：$($targetInfo.UserName) ($($targetInfo.Sid))" -ForegroundColor Gray
} else {
  Write-Host " 目标用户配置单元：当前登录账户 (HKCU) — 多账户机房请加 -TargetUser Student 并使用每机安装目录" -ForegroundColor Yellow
}
if ($DryRun) { Write-Host " 运行模式：DryRun（演练模式，不写入系统配置）" -ForegroundColor Yellow }
Write-Host "============================================================" -ForegroundColor Blue

if ($resolvedClient -like "$env:LOCALAPPDATA*" -and ($targetInfo -or (Test-IsAdministrator))) {
  Write-Warning "检测到客户端位于管理员个人目录（$env:LOCALAPPDATA），标准学生账户可能无权运行。建议安装至 C:\Program Files\YQ Arena 学生端 或 C:\YQArenaOS 并通过 -ClientExePath 指定。"
}

$userHiveRoot = "HKCU:"
$tempHiveMountName = $null
$skipUserPolicies = $false
$unloadFailed = $false

try {
  if ($targetInfo) {
    $loadedHive = "Registry::HKEY_USERS\$($targetInfo.Sid)"
    $ntUserDat = if ($targetInfo.ProfilePath) { Join-Path $targetInfo.ProfilePath "NTUSER.DAT" } else { "" }
    if (Test-Path $loadedHive) {
      $userHiveRoot = $loadedHive
    } elseif ($ntUserDat -and (Test-Path $ntUserDat)) {
      if ($DryRun) {
        Write-Host "[DRY-RUN] 将临时挂载目标用户配置单元 $ntUserDat 到 HKU\YQArenaTargetUser" -ForegroundColor Cyan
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
      $missingProfileMsg = "目标用户 $($targetInfo.UserName)（$($targetInfo.Sid)）尚未生成本地配置文件（NTUSER.DAT），严禁回退写入管理员 HKCU。请先用该账号登录一次系统后再执行用户策略。"
      if ($LockTaskManager -or $DisableWinKeys -or $DisableLockAndSwitch) {
        throw $missingProfileMsg
      }
      Write-Warning "$missingProfileMsg（本次未启用用户级注册表策略，已跳过 HKCU 操作）"
      $skipUserPolicies = $true
      $userHiveRoot = $null
    }
  }

  $sysPolPath = if ($userHiveRoot) { "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Policies\System" } else { $null }
  $expPolPath = if ($userHiveRoot) { "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer" } else { $null }

  # 1. 备份当前策略状态，便于一键回滚
  $snapshot = @{
    saved_at              = (Get-Date).ToString("o")
    server_url            = $ServerUrl
    client_exe            = $resolvedClient
    target_user           = $TargetUser
    task_mgr_hkcu         = if (-not $skipUserPolicies -and $sysPolPath) { (Get-ItemProperty -Path $sysPolPath -Name "DisableTaskMgr" -ErrorAction SilentlyContinue).DisableTaskMgr } else { $null }
    win_keys_hkcu         = if (-not $skipUserPolicies -and $expPolPath) { (Get-ItemProperty -Path $expPolPath -Name "NoWinKeys" -ErrorAction SilentlyContinue).NoWinKeys } else { $null }
    lock_ws_hkcu          = if (-not $skipUserPolicies -and $sysPolPath) { (Get-ItemProperty -Path $sysPolPath -Name "DisableLockWorkstation" -ErrorAction SilentlyContinue).DisableLockWorkstation } else { $null }
    hide_fast_switch_hklm = (Get-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System" -Name "HideFastUserSwitching" -ErrorAction SilentlyContinue).HideFastUserSwitching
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
  if ($LockTaskManager -and -not $skipUserPolicies -and $sysPolPath) {
    Set-RegDwordSafe -Path $sysPolPath -Name "DisableTaskMgr" -Value 1
  }

  # 3. 禁用 Windows 徽标快捷键（拦截 Win / Win+D / Win+E / Win+R）
  if ($DisableWinKeys -and -not $skipUserPolicies -and $expPolPath) {
    Set-RegDwordSafe -Path $expPolPath -Name "NoWinKeys" -Value 1
  }

  # 4. 可选：禁用锁屏与快速切换用户（适合考试与专机教室）
  if ($DisableLockAndSwitch) {
    if (-not $skipUserPolicies -and $sysPolPath) {
      Set-RegDwordSafe -Path $sysPolPath -Name "DisableLockWorkstation" -Value 1
    }
    Set-RegDwordSafe -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System" -Name "HideFastUserSwitching" -Value 1
  }

  # 5. 安装常驻后台守护代理（直接通过原生 Unicode Task Scheduler 执行客户端，彻底消除中文路径 ASCII 乱码损坏）
  if ($InstallWatchdogService) {
    $seatArg = if ($SeatNo -gt 0) { " --seat-no=$SeatNo" } else { "" }
    $cmdArgs = "--autostart --server-url=`"$ServerUrl`"$seatArg"

    if ($DryRun) {
      $principalDesc = if ($targetInfo) { "用户 $($targetInfo.UserName) (Interactive/Limited)" } else { "用户组 BUILTIN\Users (Limited)" }
      Write-Host "[DRY-RUN] 将注册计划任务 YQArenaWatchdog（主体：$principalDesc），直接启动：$resolvedClient $cmdArgs" -ForegroundColor Cyan
    } else {
      $action = New-ScheduledTaskAction -Execute $resolvedClient -Argument $cmdArgs
      $trigger = if ($targetInfo) {
        New-ScheduledTaskTrigger -AtLogOn -User $targetInfo.UserName
      } else {
        New-ScheduledTaskTrigger -AtLogOn
      }
      $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
      if ($targetInfo) {
        $principal = New-ScheduledTaskPrincipal -UserId $targetInfo.UserName -LogonType Interactive -RunLevel Limited
      } else {
        $principal = New-ScheduledTaskPrincipal -GroupId "BUILTIN\Users" -RunLevel Limited
      }
      Register-ScheduledTask -TaskName "YQArenaWatchdog" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description "YQ Arena OS 教室终端后台系统守护代理" -Force | Out-Null
      Write-Host "[OK] 已注册常驻守护计划任务：YQArenaWatchdog（Unicode 原生路径 + 自动重启保护已启用）" -ForegroundColor Green
      # 清理目标用户下重复的 HKCU Run 自启项，避免登录时与计划任务竞争单实例导致 --server-url / --seat-no 丢失
      if (-not $skipUserPolicies -and $userHiveRoot) {
        $runKeyPath = "$userHiveRoot\Software\Microsoft\Windows\CurrentVersion\Run"
        $dupRun = Get-ItemProperty -Path $runKeyPath -Name "YQArenaOSEduStudent" -ErrorAction SilentlyContinue
        if ($null -ne $dupRun) {
          Remove-ItemProperty -Path $runKeyPath -Name "YQArenaOSEduStudent" -Force -ErrorAction SilentlyContinue
          Write-Host "[OK] 已清理重复的用户级自启项 YQArenaOSEduStudent（统一由 YQArenaWatchdog 携带参数拉起）" -ForegroundColor Green
        }
      }
    }
  }

  # 6. 可选：为 Windows 专业版/教育版/企业版输出定制单应用 Kiosk Shell 配置文件（严格 XML 属性转义）
  if ($EnableShellLauncher) {
    $xmlTemplate = Join-Path $PSScriptRoot "kiosk-shell-launcher.xml"
    $xmlOut = Join-Path $backupDir "kiosk-shell-launcher-configured.xml"
    if ($DryRun) {
      Write-Host "[DRY-RUN] 将生成定制单应用 Kiosk 配置文件：$xmlOut" -ForegroundColor Cyan
    } elseif (Test-Path $xmlTemplate) {
      $escapedExe = Escape-XmlAttributeValue $resolvedClient
      $escapedUrl = Escape-XmlAttributeValue $ServerUrl
      $xmlText = (Get-Content -Path $xmlTemplate -Raw -Encoding UTF8).Replace("__YQ_CLIENT_EXE__", $escapedExe).Replace("__YQ_SERVER_URL__", $escapedUrl)
      $xmlText = [System.Text.RegularExpressions.Regex]::Replace($xmlText, '--server-url=&quot;[^&]*&quot;', "--server-url=&quot;$escapedUrl&quot;")
      if ($targetInfo) {
        $escapedUser = Escape-XmlAttributeValue $targetInfo.UserName
        $xmlText = $xmlText.Replace('Account Name="Student"', "Account Name=`"$escapedUser`"")
      }
      [System.IO.File]::WriteAllText($xmlOut, $xmlText, (New-Object System.Text.UTF8Encoding($false)))
      Write-Host "[OK] 已生成单应用 Kiosk Shell 模板：$xmlOut（可通过 WMI/MDM 或本地管理员导入）" -ForegroundColor Green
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

Write-Host ""
Write-Host "部署完成！建议注销或重启学生机以使 Explorer 策略完全生效；如需回滚请执行 revert-lab-policy.ps1。" -ForegroundColor Green
