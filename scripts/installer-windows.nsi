; Build with node scripts/installer-windows.mjs.
Unicode true
RequestExecutionLevel user
ManifestDPIAware true
ManifestSupportedOS all
SetCompressor /SOLID lzma
SetCompressorDictSize 16
CRCCheck force

!include "MUI2.nsh"
!include "WinVer.nsh"
!include "WordFunc.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"

!define APP "CHApoe Overlay"
; Keep the 0.2.x installation identity and setup mutex to upgrade in place.
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\ExileWorthRU"
!define RUN "Software\Microsoft\Windows\CurrentVersion\Run"
!define DESKTOP_LINK "$DESKTOP\${APP}.lnk"
!define START_LINK "$SMPROGRAMS\${APP}.lnk"

Name "${APP}"
Caption "Установка ${APP} ${VERSION}"
UninstallCaption "Удаление ${APP}"
BrandingText "${APP}   ·   ${VERSION}   ·   Windows x64"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
VIProductVersion "${FILE_VERSION}"
VIAddVersionKey /LANG=1049 "ProductName" "${APP}"
VIAddVersionKey /LANG=1049 "FileDescription" "Установка ${APP} для Windows x64"
VIAddVersionKey /LANG=1049 "FileVersion" "${FILE_VERSION}"
VIAddVersionKey /LANG=1049 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1049 "LegalCopyright" "CHApoe Overlay / ExileWorth contributors (MIT)"

!define MUI_ICON "CHApoeOverlay.ico"
!define MUI_UNICON "CHApoeOverlay.ico"
!define MUI_ABORTWARNING
!define MUI_PAGE_CUSTOMFUNCTION_SHOW WelcomeBrand
!define MUI_WELCOMEPAGE_TITLE_3LINES
!define MUI_WELCOMEPAGE_TITLE "Установка$\r$\n${APP}"
!define MUI_WELCOMEPAGE_TEXT "Оценка предметов и крафт для Path of Exile 2 на базе ExileWorth.$\r$\n$\r$\nПрограмма установится для вашей учётной записи Windows. Все компоненты уже в комплекте.$\r$\n$\r$\nПри обновлении настройки сохранятся."
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipDirectoryOnUpgrade
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckDirectory
!define MUI_DIRECTORYPAGE_TEXT_TOP "Оставьте предложенный путь или выберите пустую папку."
!insertmacro MUI_PAGE_DIRECTORY
!define MUI_COMPONENTSPAGE_TEXT_TOP "Ярлык в меню «Пуск» появится автоматически. Можно также добавить ярлык на рабочий стол."
!define MUI_COMPONENTSPAGE_NODESC
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishBrand
!define MUI_FINISHPAGE_TITLE_3LINES
!define MUI_FINISHPAGE_TITLE "${APP}$\r$\nустановлен"
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_TEXT "Выберите лигу в приложении. Клавиши и кнопки геймпада можно изменить в настройках."
!define MUI_FINISHPAGE_RUN "$INSTDIR\CHApoeOverlay.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Запустить ${APP}"
!insertmacro MUI_PAGE_FINISH

!define MUI_UNCONFIRMPAGE_TEXT_TOP "Удалить ${APP} и ярлыки программы? Настройки и личные файлы сохранятся."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!define MUI_PAGE_CUSTOMFUNCTION_SHOW un.FinishBrand
!define MUI_FINISHPAGE_TITLE "Удаление завершено"
!define MUI_FINISHPAGE_TEXT "Программа удалена. Ваши настройки сохранены."
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "Russian"

Var PreviousDirectory
Var SetupMutex
Var MigrateLegacy
Var RelaunchAfterUpgrade

; Use the app's multi-resolution icon from the installer resources in the side
; panel, with the size based on the user's display scaling.
!macro BrandPanel callback stockImage
Function ${callback}
  ShowWindow ${stockImage} ${SW_HIDE}
  nsDialogs::CreateControl STATIC ${WS_CHILD}|${WS_VISIBLE}|${SS_ICON}|${SS_CENTERIMAGE} 0 0u 0u 109u 190u ""
  Pop $0
  SetCtlColors $0 "" 0B1528
  System::Call 'kernel32::GetModuleHandleW(p 0) p.r1'
  System::Call 'user32::GetSystemMetrics(i 11) i.r2'
  IntOp $2 $2 * 3
  System::Call 'user32::LoadImageW(p r1, p 103, i ${IMAGE_ICON}, i r2, i r2, i ${LR_SHARED}) p.r3'
  SendMessage $0 ${STM_SETICON} $3 0
  ${NSD_CreateLabel} 0u 190u 109u 3u ""
  Pop $0
  SetCtlColors $0 "" 288BFF
FunctionEnd
!macroend
!insertmacro BrandPanel WelcomeBrand $mui.WelcomePage.Image
!insertmacro BrandPanel FinishBrand $mui.FinishPage.Image
!insertmacro BrandPanel un.FinishBrand $mui.FinishPage.Image

; Never terminate the running app. Its tray exit saves preferences.
!macro RequireClosed
  retry:
  System::Call 'kernel32::OpenMutexW(i 0x00100000, i 0, w "Local\Vaaluation.Windows") p.r0'
  ${If} $0 != 0
    System::Call 'kernel32::CloseHandle(p r0)'
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Закройте CHApoe Overlay или ExileWorth RU через значок рядом с часами Windows и нажмите «Повторить»." /SD IDCANCEL IDRETRY retry
    SetErrorLevel 2
    Abort
  ${EndIf}
!macroend

!macro SetupLock
  SetShellVarContext current
  SetRegView 64
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\ExileWorthRU.Setup") p.s ?e'
  Pop $0
  Pop $SetupMutex
  ${If} $SetupMutex == 0
  ${OrIf} $0 == 183
    MessageBox MB_ICONEXCLAMATION "Установка или удаление ${APP} уже выполняется." /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
!macroend

Function SkipDirectoryOnUpgrade
  ${If} $PreviousDirectory != ""
    Abort
  ${EndIf}
FunctionEnd

Function CheckDirectory
  ${If} $PreviousDirectory == ""
  ${AndIf} ${FileExists} "$INSTDIR\*.*"
    System::Call 'shlwapi::PathIsDirectoryEmptyW(w "$INSTDIR") i.r0'
    ${If} $0 == 0
      MessageBox MB_ICONEXCLAMATION "В этой папке уже есть файлы. Выберите пустую папку или создайте новую." /SD IDOK
      SetErrorLevel 2
      Abort
    ${EndIf}
  ${EndIf}
FunctionEnd

; Only remove files and links owned by the previous installation. The existing
; Steam helper keeps its original name so saved Steam launch options keep working.
Function MigrateLegacyInstall
  ReadRegDWORD $0 HKCU "${ARP}" "StartShortcut"
  ${If} $0 == 1
    Delete "$SMPROGRAMS\ExileWorth RU.lnk"
    DeleteRegValue HKCU "${ARP}" "StartShortcut"
  ${EndIf}
  ReadRegDWORD $0 HKCU "${ARP}" "DesktopShortcut"
  ${If} $0 == 1
    Delete "$DESKTOP\ExileWorth RU.lnk"
    DeleteRegValue HKCU "${ARP}" "DesktopShortcut"
  ${EndIf}
  ReadRegStr $0 HKCU "${RUN}" "ExileWorth"
  ${If} $0 == '"$INSTDIR\ExileWorth.exe" --tray'
    WriteRegStr HKCU "${RUN}" "${APP}" '"$INSTDIR\CHApoeOverlay.exe" --tray'
    DeleteRegValue HKCU "${RUN}" "ExileWorth"
  ${EndIf}
  Delete "$INSTDIR\ExileWorth.exe"
  Delete "$INSTDIR\ExileWorth.dll"
  Delete "$INSTDIR\ExileWorth.deps.json"
  Delete "$INSTDIR\ExileWorth.runtimeconfig.json"
FunctionEnd

Section "${APP} и ярлык в меню «Пуск»" Main
  SectionIn RO
  Call CheckDirectory
  !insertmacro RequireClosed
  SetErrorLevel 0
  SetOutPath "$INSTDIR"
  SetOverwrite on
  DetailPrint "Установка ${APP}…"
  File /r "CHApoe-Overlay-Windows-x64\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ${If} $MigrateLegacy == 1
    Call MigrateLegacyInstall
  ${EndIf}
  ${IfNot} ${FileExists} "${START_LINK}"
    CreateShortcut "${START_LINK}" "$INSTDIR\CHApoeOverlay.exe"
    WriteRegDWORD HKCU "${ARP}" "StartShortcut" 1
  ${EndIf}

  WriteRegStr HKCU "${ARP}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ARP}" "Publisher" "CHApoe Overlay contributors"
  WriteRegStr HKCU "${ARP}" "URLInfoAbout" "https://github.com/RacerCHA/ExileWorth-RU"
  WriteRegStr HKCU "${ARP}" "URLUpdateInfo" "https://github.com/RacerCHA/ExileWorth-RU/releases/latest"
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ARP}" "DisplayIcon" '"$INSTDIR\CHApoeOverlay.exe",0'
  WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${ARP}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${ARP}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${ARP}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
SectionEnd

Section "Ярлык на рабочем столе" Desktop
  ${IfNot} ${FileExists} "${DESKTOP_LINK}"
    CreateShortcut "${DESKTOP_LINK}" "$INSTDIR\CHApoeOverlay.exe"
    WriteRegDWORD HKCU "${ARP}" "DesktopShortcut" 1
  ${EndIf}
SectionEnd

Section -Finish
  ${IfNot} ${SectionIsSelected} ${Desktop}
    ReadRegDWORD $0 HKCU "${ARP}" "DesktopShortcut"
    ${If} $0 == 1
      Delete "${DESKTOP_LINK}"
      DeleteRegValue HKCU "${ARP}" "DesktopShortcut"
    ${EndIf}
  ${EndIf}
SectionEnd

; The app starts its own verified release with /S /UPGRADE=<pid>.
; Wait for that process to flush its profile and release its files. Never
; close another instance. The regular mutex check still applies afterwards.
Function WaitForUpdater
  IfSilent 0 done
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/UPGRADE=" $1
  IfErrors done
  StrCmp $PreviousDirectory "" refused
  IfFileExists "$PreviousDirectory\CHApoeOverlay.exe" 0 refused
  IntFmt $3 "%u" $1
  StrCmp $3 $1 0 refused
  StrCmp $1 "0" refused
  System::Call 'kernel32::OpenProcess(i 0x00100000, i 0, i r1) p.r2'
  ; The process may already be gone by the time the installer starts.
  ${If} $2 != 0
    System::Call 'kernel32::WaitForSingleObject(p r2, i 30000) i.r3'
    System::Call 'kernel32::CloseHandle(p r2)'
    StrCmp $3 0 0 refused
  ${EndIf}
  ClearErrors
  ${GetOptions} $0 "/RELAUNCH=" $RelaunchAfterUpgrade
  done:
    ClearErrors
    Return
  refused:
    SetErrorLevel 2
    Abort
FunctionEnd

Function .onInstSuccess
  ${If} $RelaunchAfterUpgrade == 1
    SetOutPath "$INSTDIR"
    Exec '"$INSTDIR\CHApoeOverlay.exe" --updated'
  ${EndIf}
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastBuild} 19041
    MessageBox MB_ICONSTOP "Нужна Windows 10 x64 (сборка 19041 или новее) либо Windows 11 x64." /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  !insertmacro SetupLock
  ReadRegStr $PreviousDirectory HKCU "${ARP}" "InstallLocation"
  Call WaitForUpdater
  ${If} $PreviousDirectory != ""
    ReadRegStr $0 HKCU "${ARP}" "DisplayVersion"
    ${VersionCompare} "$0" "${VERSION}" $1
    ${If} $1 == 1
      MessageBox MB_ICONEXCLAMATION "Уже установлена более новая версия ${APP} ($0)." /SD IDOK
      SetErrorLevel 2
      Abort
    ${EndIf}
    StrCpy $INSTDIR "$PreviousDirectory"
    ReadRegStr $0 HKCU "${ARP}" "DisplayName"
    ${If} $0 == "ExileWorth RU"
      StrCpy $MigrateLegacy 1
      ReadRegDWORD $0 HKCU "${ARP}" "DesktopShortcut"
      ${If} $0 != 1
      ${OrIfNot} ${FileExists} "$DESKTOP\ExileWorth RU.lnk"
        !insertmacro UnselectSection ${Desktop}
      ${EndIf}
    ${ElseIfNot} ${FileExists} "${DESKTOP_LINK}"
      !insertmacro UnselectSection ${Desktop}
    ${EndIf}
  ${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro SetupLock
  ReadRegStr $PreviousDirectory HKCU "${ARP}" "InstallLocation"
  ${If} $PreviousDirectory != $INSTDIR
    MessageBox MB_ICONSTOP "Откройте раздел «Приложения» в параметрах Windows и удалите установленную копию ${APP}." /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
FunctionEnd

Section "Uninstall"
  !insertmacro RequireClosed
  ReadRegStr $0 HKCU "${RUN}" "${APP}"
  ${If} $0 == '"$INSTDIR\CHApoeOverlay.exe" --tray'
    DeleteRegValue HKCU "${RUN}" "${APP}"
  ${EndIf}
  ReadRegDWORD $0 HKCU "${ARP}" "StartShortcut"
  ${If} $0 == 1
    Delete "${START_LINK}"
  ${EndIf}
  ReadRegDWORD $0 HKCU "${ARP}" "DesktopShortcut"
  ${If} $0 == 1
    Delete "${DESKTOP_LINK}"
  ${EndIf}
  !include "uninstall.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  DeleteRegKey HKCU "${ARP}"
  RMDir "$INSTDIR"
SectionEnd
