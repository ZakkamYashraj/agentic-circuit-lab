# Deploy: new GitHub repo → Render (backend) → Hugging Face (frontend)

Architecture (unchanged): the page is a static `index.html` on Hugging Face Spaces. It calls the
Qiskit + Aer + LLM backend on Render at `https://agentic-circuit-lab.onrender.com` (the `QISKIT_BACKEND`
constant in `index.html`). No API key is ever in the page or the repo.

## 1. Create the new GitHub repo (about 3 min)
1. github.com → **New repository**. Name it, e.g. `agentic-circuit-lab`, set **Public**, and do NOT add a README, .gitignore or license (the files already have them).
2. Unzip `agentic-circuit-lab-repo.zip` on your laptop.
3. Upload, either way:
   * **Browser:** on the empty repo page click **uploading an existing file**, drag in ALL files and folders from the unzipped folder (including `.gitignore`, `.env.example`, `.devcontainer`), then **Commit changes**. If hidden dotfiles don't show in Explorer, enable View → Hidden items first.
   * **Git:** in the unzipped folder:
     ```
     git init
     git add .
     git commit -m "Agentic Circuit Lab: Gemini + Grok failover, 3D chip twin, tests"
     git branch -M main
     git remote add origin https://github.com/<you>/agentic-circuit-lab.git
     git push -u origin main
     ```
4. Check on GitHub that there is NO `.env` file (only `.env.example`, which has empty values).

## 2. Point Render at the new repo (keeps the same URL and your Gemini key)
1. dashboard.render.com → open the existing service **agentic-circuit-lab**.
2. If the new repo is not visible to Render: GitHub → Settings → Applications → **Render** → Configure → Repository access → add the new repo → Save.
3. Service → **Settings** → **Build** → **Source** (Repository) → **Edit** → choose the new repo, branch `main` → Save. Render redeploys by itself.
4. Check that Settings still says Build command `pip install -r requirements.txt`, Start command `uvicorn server.app:app --host 0.0.0.0 --port $PORT`, Health check path `/api/health`.
5. **Environment** tab (keys go here only):
   | Key | Value |
   |---|---|
   | `GEMINI_API_KEY` | already there: leave it |
   | `XAI_API_KEY` | your Grok key from console.x.ai (add when you have it) |
   | `XAI_MODEL` | leave empty (auto-picks a fast model), or an exact id from console.x.ai |
   | `LLM_PRIMARY_PROVIDER` | `gemini` |
   | `LLM_FALLBACK_PROVIDER` | `grok` |
   | `PYTHON_VERSION` | `3.12.8` (if not already set) |
   Save → **Manual Deploy → Deploy latest commit** if it doesn't redeploy on its own.
6. Open `https://agentic-circuit-lab.onrender.com/api/health`. Expect `"ok": true` and `"label": "Gemini → Grok → rules"` (or `"Gemini → rules"` until the Grok key is added). Your keys never appear there.

If the Edit option is missing: create **New → Web Service** from the new repo with the same settings and env vars. It will get a different URL, so change `QISKIT_BACKEND` near the text "LIVE MODE" / `const QISKIT_BACKEND=` in `index.html` to the new URL, and re-upload `index.html` to the Space.

## 3. Hugging Face Space (frontend)
The Space is a static site and does not need the repo.
1. huggingface.co/spaces/samthomasrt/agentic-circuit-lab → **Files** → **Add file → Upload files**.
2. Upload `index.html` and `README.md` from `hf-static-space.zip` (the README there has `sdk: static`; do not upload the repo README to the Space). Commit.
3. Open the Space. The badge goes "waking up" (free Render sleeps; up to a minute), then **LIVE · Qiskit … + Aer … + Gemini → Grok → rules**.

## 4. Smoke test before recording / submitting
1. Run the default GHZ prompt. The chip should read "via Gemini" (or "via Grok" if Gemini is rate-limited, or "rules · live Qiskit" if neither key works). All three are fine and all are labelled honestly.
2. Engine Room: Qiskit row CONNECTED.
3. Factory mission tab → run it to the verified answer.
4. Local check (optional): `pip install -r requirements.txt -r requirements-dev.txt && python -m pytest -q tests` → 27 passed.
