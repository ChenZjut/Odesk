; Set search path
!addincludedir "${__FILEDIR__}"

Unicode true

; Installer initial constants
!define PRODUCT_NAME "Odesk"
!define PRODUCT_VERSION "${VERSION}"
!define PRODUCT_VERSION_NUMERIC "${VERSION_NUMERIC}"
!define PRODUCT_PUBLISHER "Odesk"
!define PRODUCT_WEB_SITE "https://www.odesk.online/"
!define APP_NAME "Odesk"
!define UNINSTALL_REG_KEY "Odesk"
!define UNLOCK_CLSID "{FBEC31A3-7425-4EB0-9A95-C0F61B79CF3A}"
!define UNLOCK_PROVIDER "Software\Microsoft\Windows\CurrentVersion\Authentication\Credential Providers\${UNLOCK_CLSID}"
!define UNLOCK_COM "Software\Classes\CLSID\${UNLOCK_CLSID}"
!define PRODUCT_SERVICE_NAME "OdeskService"

; Installer icon path
!define MUI_ICON "${__FILEDIR__}\..\..\resources\windows\odesk.ico"

; Compression settings
SetCompressor /FINAL lzma

; Request admin privileges (needed to write HKLM)
RequestExecutionLevel admin

; ------ MUI Modern UI Definition ------
!include "MUI2.nsh"
!include "nsDialogs.nsh"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE_3LINES
!define MUI_WELCOMEPAGE_TEXT "$(WelcomeDrivers)"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES

; Add run-after-install option
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_TITLE_3LINES
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchApp

!insertmacro MUI_PAGE_FINISH
!include "installer_languages.nsh"
; ------ End of MUI Definition ------

; Include LogicLib for process handling
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"
Var UpdateMode

; NSIS matches the UI language before .onInit. The primary language alone
; cannot distinguish Hong Kong and Macao from other Chinese variants.
!macro SelectChineseVariant
    ${If} $LANGUAGE = ${LANG_SIMPCHINESE}
    ${OrIf} $LANGUAGE = ${LANG_TRADCHINESE}
        System::Call 'kernel32::GetUserDefaultUILanguage() i .r0'
        ${If} $0 = 0x0c04 ; zh-HK
        ${OrIf} $0 = 0x1404 ; zh-MO
        ${OrIf} $0 = ${LANG_TRADCHINESE}
            StrCpy $LANGUAGE ${LANG_TRADCHINESE}
        ${Else}
            StrCpy $LANGUAGE ${LANG_SIMPCHINESE}
        ${EndIf}
    ${EndIf}
!macroend

Function un.onInit
    !insertmacro SelectChineseVariant
FunctionEnd

Function .onInit
    !insertmacro SelectChineseVariant
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/ODESK_UPDATE" $1
    StrCpy $UpdateMode 0
    ${IfNot} ${Errors}
        StrCpy $UpdateMode 1
    ${EndIf}
FunctionEnd

Name "${PRODUCT_NAME} ${PRODUCT_VERSION}"
OutFile "odesk-win-x64-${PRODUCT_VERSION}.exe"
VIProductVersion "${PRODUCT_VERSION_NUMERIC}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "CompanyName" "Odesk"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileDescription" "Odesk Installer"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileVersion" "${PRODUCT_VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "LegalCopyright" "Copyright (C) 2026 Odesk contributors"
VIAddVersionKey /LANG=${LANG_ENGLISH} "OriginalFilename" "odesk-win-x64-${PRODUCT_VERSION}.exe"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductName" "${PRODUCT_NAME}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductVersion" "${PRODUCT_VERSION}"
InstallDir "$PROGRAMFILES\Odesk"
InstallDirRegKey HKCU "Software\${PRODUCT_NAME}" "InstallDir"
ShowInstDetails show

Section "MainSection"
    ; The updater has already coordinated shutdown. Never kill unrelated
    ; instances by name during an unattended upgrade.
    ${If} $UpdateMode = 1
        Goto installApp
    ${EndIf}
    ; Check if Odesk is running
    StrCpy $1 "Odesk.exe"
    
    nsProcess::_FindProcess "$1"
    Pop $R0
    ${If} $R0 = 0  ;
        MessageBox MB_ICONQUESTION|MB_YESNO "$(CloseToInstall)" IDYES closeApp IDNO cancelInstall
    ${Else}
        Goto installApp
    ${EndIf}

closeApp:
    nsProcess::_KillProcess "$1"
    Pop $R0
    Sleep 500
    Goto installApp

cancelInstall:
    SetDetailsPrint both
    MessageBox MB_ICONEXCLAMATION|MB_OK "$(MUI_TEXT_ABORT_TITLE)"
    Abort

installApp:
    Call StopInstalledService

    SetOutPath "$INSTDIR"
    ; The signed release determines file versions, not filesystem timestamps.
    SetOverwrite on

    ; Main application executable path
    File /oname=Odesk.exe "..\..\..\..\build\windows\x64\release\odesk.exe"
    File "..\..\..\..\build\windows\x64\release\odesk_updater.exe"
    ; Bundle service-side binaries required by the Windows service flow
    File "..\..\..\..\build\windows\x64\release\odesk_service.exe"
    File "..\..\..\..\build\windows\x64\release\odesk_session_helper.exe"
    File "..\..\..\..\build\windows\x64\release\odesk_privacy_cursor_helper.exe"
    File "..\..\..\..\build\windows\x64\release\odesk_privacy_window.dll"
    ; Require the Slint runtime so an incomplete build cannot be packaged.
    File "..\..\..\..\build\windows\x64\release\slint_cpp.dll"
    ; Bundle the remaining runtime DLLs from the release output directory
    File /x odesk_unlock.dll /x odesk_privacy_window.dll /x slint_cpp.dll "..\..\..\..\build\windows\x64\release\*.dll"
    ; Amyuni usbmmidd_v2 virtual display driver for headless hosts. xmake
    ; copies apps\desktop\resources\windows\usbmmidd_v2 into the release
    ; output directory after building odesk; its License.txt ships with it.
    File /r "..\..\..\..\build\windows\x64\release\usbmmidd_v2"

    ; LogonUI loads this DLL as SYSTEM. Always use the native, protected
    ; system directory even when the user chooses a custom application folder.
    !if "${TARGET_ARCH}" == "x64"
        SetRegView 64
        ${DisableX64FSRedirection}
    !else
        ${IfNot} ${RunningX64}
    !endif
        SetOutPath "$SYSDIR"
        File "..\..\..\..\build\windows\x64\release\odesk_unlock.dll"
        WriteRegStr HKLM "${UNLOCK_COM}\InprocServer32" "" "$SYSDIR\odesk_unlock.dll"
        WriteRegStr HKLM "${UNLOCK_COM}\InprocServer32" "ThreadingModel" "Apartment"
        WriteRegStr HKLM "${UNLOCK_PROVIDER}" "" "Odesk"
        SetOutPath "$INSTDIR"
    !if "${TARGET_ARCH}" == "x64"
        ${EnableX64FSRedirection}
        SetRegView 32
    !else
        ${EndIf}
    !endif

    Call RegisterInstalledService

    ; Import the previous user's startup preference after installing service
    ; binaries. The migration CLI also runs during a silent updater install.
    ClearErrors
    ExecWait '"$INSTDIR\Odesk.exe" --autostart-migrate' $0
    ${If} ${Errors}
    ${OrIf} $0 != 0
        DetailPrint "$(RetryAutostart)"
        IfSilent +2
        MessageBox MB_ICONEXCLAMATION|MB_OK "$(RetryAutostart)"
    ${EndIf}

    ; Write uninstall information
    WriteUninstaller "$INSTDIR\uninstall.exe"

    WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_REG_KEY}" "DisplayName" "${PRODUCT_NAME}"
    WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_REG_KEY}" "UninstallString" "$INSTDIR\uninstall.exe"
    WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_REG_KEY}" "DisplayVersion" "${PRODUCT_VERSION}"
    WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_REG_KEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_REG_KEY}" "Publisher" "${PRODUCT_PUBLISHER}"
    WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_REG_KEY}" "URLInfoAbout" "${PRODUCT_WEB_SITE}"
    WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_REG_KEY}" "DisplayIcon" "$INSTDIR\Odesk.exe"
    WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_REG_KEY}" "NoModify" 1
    WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_REG_KEY}" "NoRepair" 1
    WriteRegStr HKCU "Software\${PRODUCT_NAME}" "InstallDir" "$INSTDIR"
SectionEnd

Section -AdditionalIcons
    ; Desktop shortcut
    CreateShortCut "$DESKTOP\${PRODUCT_NAME}.lnk" "$INSTDIR\Odesk.exe" "" "$INSTDIR\Odesk.exe"

    ; Start menu shortcut
    CreateShortCut "$SMPROGRAMS\${PRODUCT_NAME}.lnk" "$INSTDIR\Odesk.exe" "" "$INSTDIR\Odesk.exe"
SectionEnd

Section "Uninstall"
    ; Check if Odesk is running
    StrCpy $1 "Odesk.exe"
    
    nsProcess::_FindProcess "$1"
    Pop $R0
    ${If} $R0 = 0
        MessageBox MB_ICONQUESTION|MB_YESNO "$(CloseToUninstall)" IDYES closeApp IDNO cancelUninstall
    ${Else}
        Goto uninstallApp
    ${EndIf}

closeApp:
    nsProcess::_KillProcess "$1"
    Pop $R0
    Sleep 500
    Goto uninstallApp

cancelUninstall:
    SetDetailsPrint both
    MessageBox MB_ICONEXCLAMATION|MB_OK "$(MUI_UNTEXT_ABORT_TITLE)"
    Abort

uninstallApp:
    ClearErrors
    ExecWait '"$INSTDIR\Odesk.exe" --autostart-uninstall' $0
    ${If} ${Errors}
    ${OrIf} $0 != 0
        MessageBox MB_ICONEXCLAMATION|MB_OK "$(RemoveAutostartFailed)"
    ${EndIf}
    Call un.UnregisterInstalledService

    ; LogonUI loads this DLL as SYSTEM. Always use the native, protected
    ; system directory even when the user chooses a custom application folder.
    !if "${TARGET_ARCH}" == "x64"
        SetRegView 64
        ${DisableX64FSRedirection}
    !else
        ${IfNot} ${RunningX64}
    !endif
        DeleteRegKey HKLM "${UNLOCK_PROVIDER}"
        DeleteRegKey HKLM "${UNLOCK_COM}"
        Delete /REBOOTOK "$SYSDIR\odesk_unlock.dll"
    !if "${TARGET_ARCH}" == "x64"
        ${EnableX64FSRedirection}
        SetRegView 32
    !else
        ${EndIf}
    !endif

    SetShellVarContext all
    IfFileExists "$APPDATA\OdeskUnattended" 0 keepMachineProfile
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(DeleteMachineProfile)" /SD IDNO IDNO keepMachineProfile
    ClearErrors
    ExecWait '"$INSTDIR\Odesk.exe" --purge-unattended-profile' $0
    ${If} ${Errors}
    ${OrIf} $0 != 0
        MessageBox MB_ICONSTOP|MB_OK "$(PurgeFailed)"
        Abort
    ${EndIf}
keepMachineProfile:
    SetShellVarContext current
    Call un.RemoveUsbmmiddDriver

    ; Delete main executable and uninstaller
    Delete "$INSTDIR\Odesk.exe"
    Delete "$INSTDIR\odesk_updater.exe"
    Delete "$INSTDIR\odesk_service.exe"
    Delete "$INSTDIR\odesk_session_helper.exe"
    Delete "$INSTDIR\odesk_privacy_cursor_helper.exe"
    Delete "$INSTDIR\odesk_privacy_window.dll"
    Delete "$INSTDIR\uninstall.exe"

    ; Leave the install directory before removing it
    SetOutPath "$TEMP"

    ; Recursively delete installation directory
    RMDir /r "$INSTDIR"

    ; Delete desktop and start menu shortcuts
    Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCT_NAME}.lnk"

    ; Delete registry uninstall entry
    DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_REG_KEY}"

    ; Delete remembered install dir
    DeleteRegKey HKCU "Software\${PRODUCT_NAME}"

    ; Recursively delete Odesk folder in user AppData
    RMDir /r "$APPDATA\Odesk"
    RMDir /r "$LOCALAPPDATA\Odesk"
SectionEnd

; ------ Functions ------
Function LaunchApp
    ${If} $UpdateMode = 1
        Return
    ${EndIf}
    Exec "$INSTDIR\Odesk.exe"
FunctionEnd

Function .onInstFailed
    SetErrorLevel 1
FunctionEnd

Function StopInstalledService
    IfFileExists "$INSTDIR\Odesk.exe" 0 stop_with_sc
    IfFileExists "$INSTDIR\odesk_service.exe" 0 stop_with_sc

    DetailPrint "$(StopService)"
    ExecWait '"$INSTDIR\Odesk.exe" --service-stop' $0
    ${If} $0 = 0
        Return
    ${EndIf}

stop_with_sc:
    DetailPrint "$(StopService) (SCM)"
    ExecWait '"$SYSDIR\sc.exe" stop ${PRODUCT_SERVICE_NAME}' $0
    ${If} $0 != 0
    ${AndIf} $0 != 1060
    ${AndIf} $0 != 1062
        MessageBox MB_ICONSTOP|MB_OK "$(StopFailed)$\r$\n$(MUI_TEXT_ABORT_TITLE)"
        Abort
    ${EndIf}
    Sleep 1500
FunctionEnd

Function RegisterInstalledService
    IfFileExists "$INSTDIR\Odesk.exe" 0 missing_service_binary
    IfFileExists "$INSTDIR\odesk_service.exe" 0 missing_service_binary
    IfFileExists "$INSTDIR\odesk_session_helper.exe" 0 missing_service_binary

    DetailPrint "$(RegisterService)"
    ExecWait '"$INSTDIR\odesk_service.exe" --install' $0
    ${If} $0 != 0
        MessageBox MB_ICONSTOP|MB_OK "$(RegistrationFailed)$\r$\n$LOCALAPPDATA\Odesk\logs\odesk-service-cli.log$\r$\n$(MUI_TEXT_ABORT_TITLE)"
        Abort
    ${EndIf}

    ; Preserve an existing unattended opt-in and resume it after upgrades.
    ; A fresh install still registers the ordinary on-demand lock-screen service.
    SetRegView 64
    ReadRegDWORD $1 HKLM "Software\Odesk\Unattended" "Enabled"
    SetRegView 32
    ${If} $1 = 1
        ExecWait '"$INSTDIR\odesk_service.exe" --start' $0
        ${If} $0 != 0
            MessageBox MB_ICONEXCLAMATION|MB_OK "$(RestartUnattendedFailed)"
        ${EndIf}
    ${EndIf}
    DetailPrint "$(ServiceRegistered)"

    Return

missing_service_binary:
    MessageBox MB_ICONSTOP|MB_OK "$(NoServiceFiles)$\r$\n$(MUI_TEXT_ABORT_TITLE)"
    Abort
FunctionEnd

Function un.UnregisterInstalledService
    ; Also disarm unattended startup when removal must fall back to sc.exe.
    SetRegView 64
    DeleteRegKey HKLM "Software\Odesk\Unattended"
    SetRegView 32
    IfFileExists "$INSTDIR\odesk_service.exe" 0 unregister_with_sc

    DetailPrint "$(RemoveService)"
    ; --uninstall stops the service before deleting it.
    ExecWait '"$INSTDIR\odesk_service.exe" --uninstall' $0
    ${If} $0 = 0
        Return
    ${EndIf}

unregister_with_sc:
    DetailPrint "$(RemoveService) (SCM)"
    ExecWait '"$SYSDIR\sc.exe" stop ${PRODUCT_SERVICE_NAME}' $0
    ${If} $0 != 0
    ${AndIf} $0 != 1060
    ${AndIf} $0 != 1062
        MessageBox MB_ICONSTOP|MB_OK "$(StopFailed)$\r$\n$(MUI_UNTEXT_ABORT_TITLE)"
        Abort
    ${EndIf}
    Sleep 1500

    ExecWait '"$SYSDIR\sc.exe" delete ${PRODUCT_SERVICE_NAME}' $0
    ${If} $0 != 0
    ${AndIf} $0 != 1060
        MessageBox MB_ICONSTOP|MB_OK "$(RemoveFailed)$\r$\n$(MUI_UNTEXT_ABORT_TITLE)"
        Abort
    ${EndIf}
FunctionEnd

; The session helper (or an elevated Odesk) installs the bundled usbmmidd
; driver on first headless use and records HKLM\SOFTWARE\Odesk\
; UsbmmiddDriverInstalled in the 64-bit registry view. Only a driver Odesk
; installed is removed here; one set up by the user for other software stays.
; deviceinstaller64.exe resolves usbmmIdd.dll relative to the working
; directory, so run it from the driver folder. Failures are logged, not fatal:
; the driver can still be removed from Device Manager.
Function un.RemoveUsbmmiddDriver
    IfFileExists "$INSTDIR\usbmmidd_v2\deviceinstaller64.exe" 0 done

    SetRegView 64
    ClearErrors
    ReadRegDWORD $0 HKLM "Software\${PRODUCT_NAME}" "UsbmmiddDriverInstalled"
    ${If} ${Errors}
    ${OrIf} $0 != 1
        SetRegView lastused
        Return
    ${EndIf}

    DetailPrint "$(RemoveDriver)"
    SetOutPath "$INSTDIR\usbmmidd_v2"
    ; Unplug every virtual monitor first (the driver allows up to four).
    StrCpy $1 0
unplug_loop:
    nsExec::ExecToLog '"$INSTDIR\usbmmidd_v2\deviceinstaller64.exe" enableidd 0'
    Pop $2
    IntOp $1 $1 + 1
    ${If} $2 = 0
    ${AndIf} $1 < 4
        Goto unplug_loop
    ${EndIf}
    nsExec::ExecToLog '"$INSTDIR\usbmmidd_v2\deviceinstaller64.exe" stop usbmmidd'
    Pop $2
    nsExec::ExecToLog '"$INSTDIR\usbmmidd_v2\deviceinstaller64.exe" remove usbmmidd'
    Pop $2
    ${If} $2 != 0
        DetailPrint "$(DriverRemovalFailed)"
    ${EndIf}
    SetOutPath "$TEMP"

    DeleteRegValue HKLM "Software\${PRODUCT_NAME}" "UsbmmiddDriverInstalled"
    DeleteRegKey /ifempty HKLM "Software\${PRODUCT_NAME}"
    SetRegView lastused

done:
FunctionEnd
