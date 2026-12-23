!include "FileFunc.nsh"

!define YQ_LEGACY_PRODUCT "YQ Arena 具身智能教育实训平台"

!macro YQ_STARTUP_NAME
  !if "${BUNDLEID}" == "ai.yuanqee.arena.edu.student"
    StrCpy $R4 "YQArenaOSEduStudent"
  !else
    StrCpy $R4 "YQArenaOSEdu"
  !endif
!macroend

!macro NSIS_HOOK_PREINSTALL
  !if "${BUNDLEID}" == "ai.yuanqee.arena.edu"
    ; Keep the installed path when upgrading the old combined desktop app.
    ${If} $CmdLineInstallDir == ""
    ${AndIf} $PreviousInstallDir == ""
      ReadRegStr $R2 SHCTX "${MANUKEY}\${YQ_LEGACY_PRODUCT}" ""
      ${If} $R2 != ""
      ${AndIf} ${FileExists} "$R2\${MAINBINARYNAME}.exe"
        StrCpy $PreviousInstallDir $R2
        StrCpy $INSTDIR $R2
        SetOutPath "$INSTDIR"
      ${EndIf}
    ${EndIf}
  !endif
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro YQ_STARTUP_NAME
  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "/NOAUTOSTART" $R1
  ${If} ${Errors}
  ${AndIf} $PreviousInstallDir == ""
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "$R4" '"$INSTDIR\${MAINBINARYNAME}.exe" --autostart'
  ${EndIf}

  !if "${BUNDLEID}" == "ai.yuanqee.arena.edu"
    ReadRegStr $R2 SHCTX "${MANUKEY}\${YQ_LEGACY_PRODUCT}" ""
    ${If} $R2 == $INSTDIR
      ; The new teacher entry owns this same installation and uninstaller.
      DeleteRegKey SHCTX "${WINDOWSUNINSTKEY}\${YQ_LEGACY_PRODUCT}"
      DeleteRegValue SHCTX "${MANUKEY}\${YQ_LEGACY_PRODUCT}" ""
    ${EndIf}
  !endif
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    !insertmacro YQ_STARTUP_NAME
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "$R4"
  ${EndIf}
!macroend
