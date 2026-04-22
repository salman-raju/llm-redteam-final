@echo off
:: ============================================================
:: start_server.bat — Start the LLM Red Team Flask backend
:: ============================================================
echo.
echo  RedTeam AI Backend — Starting Flask...
echo.

:: Activate virtual environment
call venv\Scripts\activate.bat

:: Start Flask server
python app.py

pause
