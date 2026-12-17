; YQ Arena OS 教育版 Windows NSIS 商业安装/卸载钩子
; - 默认写入当前用户开机自启动（HKCU\...\Run\YQArenaOSEdu），无需管理员权限
; - 静默安装可选参数：
;     /NOAUTOSTART  跳过开机自启动注册
;     /CLIENTONLY   配置为教室机位纯客户端模式（不启动本地校内服务端，适合 20-40 台学生机镜像）
; - 卸载时自动清理开机自启动注册表项与部署配置文件，不留残留

!macro customInstall
  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "/NOAUTOSTART" $R1
  ${if} ${Errors}
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "YQArenaOSEdu" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --autostart'
  ${endIf}

  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "/CLIENTONLY" $R2
  ${ifNot} ${Errors}
    FileOpen $R3 "$INSTDIR\resources\deployment-mode.json" w
    FileWrite $R3 '{"mode":"client"}'
    FileClose $R3
  ${endIf}
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "YQArenaOSEdu"
  Delete "$INSTDIR\resources\deployment-mode.json"
!macroend
