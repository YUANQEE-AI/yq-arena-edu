; YQ Arena OS 教育版 Tauri 2 Windows NSIS 商业安装/卸载钩子
; - 默认写入当前用户开机自启动（HKCU\...\Run\YQArenaOSEdu），无需管理员权限
; - 静默安装可选参数：
;     /NOAUTOSTART  跳过开机自启动注册
;     /CLIENTONLY   配置为教室机位纯客户端模式（不启动内置 Rust 校内服务端）
; - 卸载时自动清理开机自启动注册表项与部署配置文件，不留残留

!include "FileFunc.nsh"

!macro NSIS_HOOK_POSTINSTALL
  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "/NOAUTOSTART" $R1
  ${If} ${Errors}
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "YQArenaOSEdu" '"$INSTDIR\${MAINBINARYNAME}.exe" --autostart'
  ${EndIf}

  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "/CLIENTONLY" $R2
  ${IfNot} ${Errors}
    FileOpen $R3 "$INSTDIR\deployment-mode.json" w
    FileWrite $R3 '{"mode":"client"}'
    FileClose $R3
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "YQArenaOSEdu"
  Delete "$INSTDIR\deployment-mode.json"
!macroend
