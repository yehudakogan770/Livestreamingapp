; Windows installer hooks for the apps that ship FFmpeg (Lumora, Lumora
; Studio, Lumora Titler). An FFmpeg left running from the app's folder (a
; recording or stream still closing, or one left behind after a crash) keeps
; ffmpeg.exe locked, and the installer then can't replace it ("Error opening
; file for writing"). Before copying or removing files, stop only the FFmpeg
; that runs from this app's own folder.

!macro LUMORA_STOP_FFMPEG
  ; Asked through WMI, which gives every program's path even to this 32-bit installer.
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $$_.Name -eq 'ffmpeg.exe' -and $$_.ExecutablePath -eq '$INSTDIR\ffmpeg.exe' } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
  Pop $0
  ; Windows lets go of the file a moment after the program ends.
  Sleep 800
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro LUMORA_STOP_FFMPEG
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro LUMORA_STOP_FFMPEG
!macroend
