@echo off
setlocal
echo ===================================================
echo   Building Minecraft Model Converter (CLI)
echo ===================================================

set "CSC_PATH=C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC_PATH%" set "CSC_PATH=C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe"

if not exist "%CSC_PATH%" (
    echo [ERROR] Microsoft .NET Framework compiler csc.exe was not found.
    exit /b 1
)

echo Compiling src\ModelConverter.cs...
"%CSC_PATH%" /target:exe /out:java2bedrock.exe /nologo src\ModelConverter.cs
if %ERRORLEVEL% equ 0 (
    echo [SUCCESS] Built java2bedrock.exe successfully!
) else (
    echo [ERROR] Compilation failed!
    exit /b 1
)
endlocal
