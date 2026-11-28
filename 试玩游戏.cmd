@echo off
cd /d "%~dp0"
if not exist "node_modules\vite\package.json" call npm.cmd ci
if not exist "node_modules\vite\package.json" exit /b 1
if not exist "dist\index.html" call npm.cmd run build
if not exist "dist\index.html" exit /b 1
node -e "import('vite').then(async({preview})=>{const s=await preview({preview:{host:'127.0.0.1',port:18151,open:true}});s.printUrls()}).catch(e=>{console.error(e);process.exitCode=1})"
