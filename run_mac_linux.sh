#!/usr/bin/env bash
# Agentic Circuit Lab - live backend (Qiskit + Aer + optional Gemini)
# Optional: export GEMINI_API_KEY=your-key   before running
set -e
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
source .venv/bin/activate
pip install -q -r requirements.txt
echo "Open http://localhost:8000 in your browser. Ctrl+C to stop."
exec uvicorn server.app:app --port 8000
