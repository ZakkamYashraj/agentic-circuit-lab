#!/usr/bin/env bash
# One command to install (if needed) and start the live lab on port 8000.
# Codespaces runs this automatically; you can also run it by hand:  bash start.sh
# Safe to run again: it skips the install when packages are already there,
# and it does nothing if the server is already running.
set -u
cd "$(dirname "$0")"
LOG=/tmp/lab.log

deps_ok() { python -c "import qiskit, qiskit_aer, fastapi, uvicorn; from google import genai" >/dev/null 2>&1; }

# Only one install at a time (a second pip running alongside the first causes conflicts).
exec 9>/tmp/lab-install.lock
flock 9
if ! deps_ok; then
  echo "Installing Qiskit, Qiskit Aer, FastAPI ... (first time only, 2-4 minutes)"
  for attempt in 1 2 3; do
    pip install --no-cache-dir --prefer-binary --retries 10 --timeout 120 -r requirements.txt && break
    echo "pip failed (attempt $attempt), retrying in 10 s ..."; sleep 10
  done
fi
flock -u 9
deps_ok || { echo "Install failed. Run: pip install -r requirements.txt   and look at the error."; exit 1; }

if [ "${1:-}" = "--install-only" ]; then exit 0; fi

if curl -fs http://localhost:8000/api/health >/dev/null 2>&1; then
  echo "Server already running: open the Ports tab, port 8000."
  exit 0
fi
setsid nohup python -m uvicorn server.app:app --host 0.0.0.0 --port 8000 > "$LOG" 2>&1 &
for i in $(seq 1 30); do
  if curl -fs http://localhost:8000/api/health >/dev/null 2>&1; then
    echo "Lab is running on port 8000. Open the Ports tab and click the globe next to 8000."
    exit 0
  fi
  sleep 1
done
echo "Server did not start. Last lines of $LOG:"; tail -20 "$LOG"; exit 1
