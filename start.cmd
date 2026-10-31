@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js tidak ditemukan. Install Node.js lalu jalankan ulang.
  pause
  exit /b 1
)
if not defined CELMS_CPANEL_ENV_FILE set "CELMS_CPANEL_ENV_FILE=%LOCALAPPDATA%\hermes\secrets\celms-cpanel.env"
if exist "%CELMS_CPANEL_ENV_FILE%" (
  echo Secret cPanel ditemukan: %CELMS_CPANEL_ENV_FILE%
) else (
  echo PERINGATAN: secret cPanel belum ada. Monitoring live akan melaporkan not_configured.
)
if not defined CELMS_RELEASES_ROOT set "CELMS_RELEASES_ROOT=%~dp0..\celms-releases"
echo Buka http://127.0.0.1:4310 setelah server siap.
echo Scheduler release monitor berjalan otomatis tiap 5 menit selama jendela ini terbuka.
echo Tutup jendela ini atau tekan Ctrl+C untuk menghentikan dashboard.
node server.mjs < NUL
pause
