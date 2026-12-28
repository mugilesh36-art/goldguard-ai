@echo off
title GoldGuard AI - Gold Loan Protection System
echo ============================================
echo   GoldGuard AI - Starting Live Server
echo ============================================
if not exist venv (
    echo Creating Python virtual environment...
    python -m venv venv
)
call venv\Scripts\activate.bat
echo Installing dependencies...
pip install -r requirements.txt
echo.
echo Starting GoldGuard AI at http://127.0.0.1:5000/
start http://127.0.0.1:5000/
python app.py
pause
