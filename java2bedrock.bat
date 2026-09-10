@echo off
setlocal
set "SCRIPT_DIR=%~dp0"
if not exist "%SCRIPT_DIR%java2bedrock.exe" (
    echo [INFO] java2bedrock.exe not found. Building now...
    call "%SCRIPT_DIR%build.bat"
)
"%SCRIPT_DIR%java2bedrock.exe" %*
endlocal
