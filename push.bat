@echo off
cd /d "%~dp0"
echo ==============================================
echo BUILDING METHMI WORK HUB FOR PRODUCTION...
echo ==============================================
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
git commit -m "feat: complete professional enterprise modular rebuild (TypeScript, POS, Inventory, Branch Portal, HQ Submissions)"
git push origin main
echo ==============================================
echo UPLOAD COMPLETED SUCCESSFULLY!
echo ==============================================
timeout /t 3
