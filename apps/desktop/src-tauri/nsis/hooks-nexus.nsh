; Installer of the version for Nexus Mods (tauri.nexus.conf.json): the usual hooks plus one question.

!define NEXUS_EDITION
!include "${TAURIDIR}\nsis\hooks.nsh"

; Tauri includes the hooks before its own pages, so this "page" runs first. It shows no page, only a
; question when the version that updates itself is installed: that one would be replaced and stop
; updating. "No" is preselected and changes nothing. Silent and passive runs (`/S`, `/P`) never ask.
Page custom AskBeforeReplacing

; The function stands in this hook because Tauri's names it needs (UNINSTKEY, $PassiveMode) do not
; exist yet up here; where Tauri inserts the hook, they do.
!macro NSIS_HOOK_PREFINISHPAGE
  Function AskBeforeReplacing
    ${If} $PassiveMode <> 1
      ReadRegStr $0 SHCTX "${UNINSTKEY}" "UninstallString"
      ReadRegStr $1 SHCTX "${UNINSTKEY}" "Edition"
      ${If} $0 != ""
      ${AndIf} $1 != "nexus"
        MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(nexusReplaces)" /SD IDYES IDYES +2
          Quit
      ${EndIf}
    ${EndIf}
    Abort ; no page to show, go on
  FunctionEnd
!macroend
