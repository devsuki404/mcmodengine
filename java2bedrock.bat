@echo off
setlocal
set "SCRIPT_DIR=%~dp0"

if not exist "%SCRIPT_DIR%java2bedrock.exe" (
    echo [INFO] java2bedrock.exe not found. Building now...
    call "%SCRIPT_DIR%build.bat"
    if not exist "%SCRIPT_DIR%java2bedrock.exe" (
        echo [ERROR] Failed to compile java2bedrock.exe
        exit /b 1
    )
)

"%SCRIPT_DIR%java2bedrock.exe" %*
exit /b %ERRORLEVEL%
