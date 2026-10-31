@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js tidak ditemukan. Install Node.js lalu jalankan ulang.
  pause
  exit /b 1
)
echo Buka http://127.0.0.1:4310 setelah server siap.
echo Tutup jendela ini atau tekan Ctrl+C untuk menghentikan dashboard.
node server.mjs
pause
