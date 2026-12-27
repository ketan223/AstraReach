@echo off
cd /d "%~dp0"
docker info >nul 2>&1
if errorlevel 1 (
 echo Open Docker Desktop and wait for the engine to start, then retry.
 pause
 exit /b 1
)
if not exist .env powershell -NoProfile -Command "'SEARCH_SECRET=' + [guid]::NewGuid().ToString('N') | Set-Content -Encoding ascii .env"
docker compose up -d --build --wait
if errorlevel 1 (
 pause
 exit /b 1
)
start "" http://127.0.0.1:5000/
