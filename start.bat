@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo 建立虛擬環境 .venv ...
  py -3 -m venv .venv 2>nul || python -m venv .venv
)
.venv\Scripts\python.exe -m pip install -q -r requirements.txt
if not exist .env (
  copy .env.example .env >nul
  echo 已建立 .env，請先編輯 DomJudge 設定後再執行一次。
  notepad .env
  exit /b
)
.venv\Scripts\python.exe server.py %*
