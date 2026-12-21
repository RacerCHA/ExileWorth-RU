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

!define APP "ExileWorth RU"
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
VIAddVersionKey /LANG=1049 "LegalCopyright" "ExileWorth contributors (MIT)"

!define MUI_ICON "ExileWorth.ico"
!define MUI_UNICON "ExileWorth.ico"
!define MUI_ABORTWARNING
!define MUI_PAGE_CUSTOMFUNCTION_SHOW WelcomeBrand
!define MUI_WELCOMEPAGE_TITLE "Установка ${APP}"
!define MUI_WELCOMEPAGE_TEXT "Оценка предметов и планирование крафта в русской версии Path of Exile 2.$\r$\n$\r$\nПрограмма установится только для вашей учётной записи Windows. Все необходимые компоненты уже в комплекте.$\r$\n$\r$\nПри обновлении ваши настройки сохранятся."
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipDirectoryOnUpgrade
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckDirectory
!define MUI_DIRECTORYPAGE_TEXT_TOP "Выберите отдельную пустую папку для ${APP} или оставьте предложенный путь."
!insertmacro MUI_PAGE_DIRECTORY
!define MUI_COMPONENTSPAGE_TEXT_TOP "Ярлык в меню «Пуск» будет создан автоматически. Выберите, нужен ли дополнительный ярлык на рабочем столе."
!define MUI_COMPONENTSPAGE_NODESC
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishBrand
!define MUI_FINISHPAGE_TITLE "${APP} установлен"
!define MUI_FINISHPAGE_TEXT "Запустите приложение и выберите лигу. Клавиши для оценки предметов и кнопки геймпада можно изменить в настройках."
!define MUI_FINISHPAGE_RUN "$INSTDIR\ExileWorth.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Запустить ${APP}"
!insertmacro MUI_PAGE_FINISH

!define MUI_UNCONFIRMPAGE_TEXT_TOP "Удалить ${APP} и ярлыки программы? Настройки и личные файлы сохранятся."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!define MUI_PAGE_CUSTOMFUNCTION_SHOW un.FinishBrand
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "Russian"

Var PreviousDirectory
Var SetupMutex

; Use the app's multi-resolution icon from the installer resources in the side
; panel, with the size based on the user's display scaling.
!macro BrandPanel callback stockImage
Function ${callback}
  ShowWindow ${stockImage} ${SW_HIDE}
  nsDialogs::CreateControl STATIC ${WS_CHILD}|${WS_VISIBLE}|${SS_ICON}|${SS_CENTERIMAGE} 0 0u 0u 109u 190u ""
  Pop $0
  SetCtlColors $0 "" 171015
  System::Call 'kernel32::GetModuleHandleW(p 0) p.r1'
  System::Call 'user32::GetSystemMetrics(i 11) i.r2'
  IntOp $2 $2 * 3
  System::Call 'user32::LoadImageW(p r1, p 103, i ${IMAGE_ICON}, i r2, i r2, i ${LR_SHARED}) p.r3'
  SendMessage $0 ${STM_SETICON} $3 0
  ${NSD_CreateLabel} 0u 190u 109u 3u ""
  Pop $0
  SetCtlColors $0 "" C51F32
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
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Закройте ExileWorth через значок рядом с часами Windows и нажмите «Повторить»." /SD IDCANCEL IDRETRY retry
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

Section "${APP} и ярлык в меню «Пуск»" Main
  SectionIn RO
  Call CheckDirectory
  !insertmacro RequireClosed
  SetErrorLevel 0
  SetOutPath "$INSTDIR"
  SetOverwrite on
  DetailPrint "Установка ${APP}…"
  File /r "ExileWorth-Windows-x64\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ${IfNot} ${FileExists} "${START_LINK}"
    CreateShortcut "${START_LINK}" "$INSTDIR\ExileWorth.exe"
    WriteRegDWORD HKCU "${ARP}" "StartShortcut" 1
  ${EndIf}

  WriteRegStr HKCU "${ARP}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ARP}" "Publisher" "ExileWorth RU contributors"
  WriteRegStr HKCU "${ARP}" "URLInfoAbout" "https://github.com/RacerCHA/ExileWorth-RU"
  WriteRegStr HKCU "${ARP}" "URLUpdateInfo" "https://github.com/RacerCHA/ExileWorth-RU/releases/latest"
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ARP}" "DisplayIcon" '"$INSTDIR\ExileWorth.exe",0'
  WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${ARP}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${ARP}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${ARP}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
SectionEnd

Section "Ярлык на рабочем столе" Desktop
  ${IfNot} ${FileExists} "${DESKTOP_LINK}"
    CreateShortcut "${DESKTOP_LINK}" "$INSTDIR\ExileWorth.exe"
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

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastBuild} 19041
    MessageBox MB_ICONSTOP "Нужна Windows 10 x64 (сборка 19041 или новее) либо Windows 11 x64." /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  !insertmacro SetupLock
  ReadRegStr $PreviousDirectory HKCU "${ARP}" "InstallLocation"
  ${If} $PreviousDirectory != ""
    ReadRegStr $0 HKCU "${ARP}" "DisplayVersion"
    ${VersionCompare} "$0" "${VERSION}" $1
    ${If} $1 == 1
      MessageBox MB_ICONEXCLAMATION "Уже установлена более новая версия ${APP} ($0)." /SD IDOK
      SetErrorLevel 2
      Abort
    ${EndIf}
    StrCpy $INSTDIR "$PreviousDirectory"
    ${IfNot} ${FileExists} "${DESKTOP_LINK}"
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
  ReadRegStr $0 HKCU "${RUN}" "ExileWorth"
  ${If} $0 == '"$INSTDIR\ExileWorth.exe" --tray'
    DeleteRegValue HKCU "${RUN}" "ExileWorth"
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
