; Inlay's own steps in Tauri's installer (bundle.windows.nsis.installerHooks).
; Updating by hand runs the old uninstaller first and nothing tells it an install follows, so what an update must keep
; (Start with Windows) is remembered in a small file beside the settings, and settings go only when the user ticks
; "Delete the application data".

; The first page and the file's details (Emre, 27 Dec 2026).
!define MUI_WELCOMEPAGE_TITLE "Welcome to ${PRODUCTNAME}"
!define MUI_WELCOMEPAGE_TEXT "Your controller becomes a keyboard and mouse.$\r$\n$\r$\nInlay installs just for you, so no administrator password is needed.$\r$\n$\r$\nClick Next to continue."
VIAddVersionKey "CompanyName" "dakingeman"

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    ; Game Bar's switches as they were, while undo.ini and inlay.exe are still there.
    ${If} $DeleteAppDataCheckboxState = 1
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --put-back'
    ${EndIf}
    ; Start with Windows: only a shortcut to this copy.
    !insertmacro IsShortcutTarget "$SMSTARTUP\Inlay.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $0
    ${If} $0 = 1
      Delete "$SMSTARTUP\Inlay.lnk"
      CreateDirectory "$APPDATA\Inlay"
      FileOpen $0 "$APPDATA\Inlay\start-with-windows" w
      FileClose $0
    ${EndIf}
  ${EndIf}
!macroend

; The installer ends a running Inlay at once: the person's own arrow back, without the lit key (SPI_SETCURSORS).
!macro OWN_ARROW
  System::Call 'user32::SystemParametersInfoW(i 0x57, i 0, p 0, i 0)'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro OWN_ARROW
  ${If} ${FileExists} "$APPDATA\Inlay\start-with-windows"
    CreateShortcut "$SMSTARTUP\Inlay.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--startup"
    Delete "$APPDATA\Inlay\start-with-windows"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro OWN_ARROW
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    RmDir /r "$APPDATA\Inlay"
    RmDir /r "$LOCALAPPDATA\Inlay"
  ${EndIf}
!macroend
