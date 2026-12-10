@echo off
cd /d "%~dp0"
echo ==============================================
echo BUILDING METHMI WORK HUB FOR PRODUCTION...
echo ==============================================
if not exist node_modules call npm.cmd install
call npm.cmd run build
if %errorlevel% neq 0 (
    echo BUILD FAILED! Aborting git push.
    pause
    exit /b %errorlevel%
)
echo ==============================================
echo UPLOADING UPDATES TO GITHUB...
echo ==============================================
git add .
git commit -m "Lesi Pay commission, own/partner shops, full profit dashboard, Sinhala and Tamil"
git push origin main
if %errorlevel% neq 0 (
    echo UPLOAD FAILED! The live site was not changed.
    pause
    exit /b 1
)
echo ==============================================
echo UPLOAD COMPLETED SUCCESSFULLY!
echo ==============================================
timeout /t 3
