@echo off
setlocal
rem AE Toolkit stdio MCP launcher - DELIVERY TEMPLATE (no machine-specific paths).
rem Locates core/dist/src/server.js relative to this script. Requires "node" on PATH.
rem GUI MCP hosts often lack PATH: use config/mcp.json.example with ABSOLUTE paths instead.
set "ROOT=%~dp0"
set "NODE_EXE=node"
set "SERVER=%ROOT%core\dist\src\server.js"
if not exist "%SERVER%" (
  echo [AE Toolkit] ERROR: %SERVER% not found. Run "npm install ^&^& npm run build" in core/ first.
  exit /b 1
)
"%NODE_EXE%" "%SERVER%" %*
