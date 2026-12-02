@echo off
cd /d %~dp0
py -m pip install -q -r requirements.txt
py -m uvicorn server.app:app --host 127.0.0.1 --port 8000
