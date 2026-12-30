; Additions to Tauri's installer, see `installerHooks` in tauri.conf.json.

; The uninstaller has a check box that also deletes the favorites, notes and settings. Ask once
; more before that happens. "No" is preselected; it still uninstalls GameHub but keeps the data.
; Silent and passive runs (`/S`, `/P`) and updates never ask.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
  ${AndIf} $PassiveMode <> 1
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$(deleteAppDataConfirm)" /SD IDYES IDYES +2
      StrCpy $DeleteAppDataCheckboxState 0
  ${EndIf}
!macroend

; Which version is installed: only the one for Nexus Mods leaves a mark (hooks-nexus.nsh). Installing
; the normal version over it takes the mark away.
!macro NSIS_HOOK_POSTINSTALL
  !ifdef NEXUS_EDITION
    WriteRegStr SHCTX "${UNINSTKEY}" "Edition" "nexus"
  !else
    DeleteRegValue SHCTX "${UNINSTKEY}" "Edition"
  !endif
!macroend
