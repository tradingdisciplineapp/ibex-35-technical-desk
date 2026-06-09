@echo off
setlocal
cd /d "%~dp0"

set "RUNTIME_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"

if exist "%RUNTIME_NODE%" (
  set "NODE_EXE=%RUNTIME_NODE%"
) else (
  where node >nul 2>nul
  if errorlevel 1 (
    echo No se encontro Node.js.
    echo Instala Node 20+ o ejecuta esta app desde Codex con el runtime incluido.
    pause
    exit /b 1
  )
  set "NODE_EXE=node"
)

echo.
echo IBEX 35 Technical Desk
echo ----------------------
echo URL: http://127.0.0.1:4173
echo.
echo Deja esta ventana abierta mientras uses la aplicacion.
echo Para cerrar el servidor, pulsa CTRL+C.
echo.

start "" /b cmd /c "timeout /t 2 >nul & start http://127.0.0.1:4173"
"%NODE_EXE%" server.js

echo.
echo El servidor se ha detenido.
pause
