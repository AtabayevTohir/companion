#!/bin/sh
# Mac / Linux: ./run.sh   then open http://localhost:8000
cd "$(dirname "$0")"
python3 -m pip install -q -r requirements.txt || python3 -m pip install -q --user -r requirements.txt
python3 -m uvicorn server.app:app --host 127.0.0.1 --port 8000
