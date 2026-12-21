# Agentic Circuit Lab (v5, 3D) · Track 08: Agentic AI in Quantum Computing

> **Team project.** Built by our team at the **Quantum-Learn-A-Thon**, VIT Chennai (INTRINO × SCOPE × TRC), Track 08: Agentic AI in Quantum Computing (Round 1, 14 Dec 2026). This is my copy of our submission; the original repository is [rtsamthomas-ux/quantum_learn_a_thon](https://github.com/rtsamthomas-ux/quantum_learn_a_thon).
> Team: Zakkam Yashraj ([@ZakkamYashraj](https://github.com/ZakkamYashraj)), [@rtsamthomas-ux](https://github.com/rtsamthomas-ux) and teammates.

An interactive **3D** lab where an AI agent plans, generates, simulates, analyzes and refines quantum circuits: SWAP routing for a chip's coupling map, CNOT reduction, debugging, error mitigation, and a **real-life Industry 4.0 problem** (keeping a factory digital twin's wireless IoT gateways from interfering) solved with QAOA through the same agent loop.

![3D agent console: SWAP inserted on a 3D chip](screenshots/07-agent-swap-insertion.jpg)

## Links
- **Live app (Hugging Face Space):** https://huggingface.co/spaces/samthomasrt/agentic-circuit-lab
- **Qiskit + Aer + LLM backend (Render):** https://agentic-circuit-lab.onrender.com/api/health (free plan: the first request after it sleeps takes up to a minute)
- **Kaggle notebook:** [`agentic-circuit-lab-track8.ipynb`](agentic-circuit-lab-track8.ipynb)
- **Deploy guide:** [`DEPLOY.md`](DEPLOY.md)

## Quick start
```bash
pip install -r requirements.txt
uvicorn server.app:app --port 8000        # open http://localhost:8000
# optional: copy .env.example to .env and add GEMINI_API_KEY / XAI_API_KEY (never commit .env)
pip install -r requirements-dev.txt && python -m pytest -q tests   # 27 tests, mocked APIs
```
Opening `index.html` directly also works: the browser simulator runs everything, and the page connects to the hosted Qiskit backend when it is awake. After editing `src/*.js`, run `npm install && npm run build`.

## LLM planners: Gemini first, Grok as backup, rules always

The agent's planner is chosen per run by `server/providers.py`:

```
request → Gemini (primary) ──fails──▶ Grok (secondary) ──fails──▶ deterministic rules
              │                            │                            │
              └────── every answer is re-checked by Qiskit Statevector / transpiler / Aer ──────┘
```

* **Gemini** (`GEMINI_API_KEY`, `GEMINI_MODEL`) runs the tool-calling agent through the Google Gen AI SDK.
* **Grok** (`XAI_API_KEY`, `XAI_MODEL`) runs the *same* tools through xAI's OpenAI-compatible API (`https://api.x.ai/v1`, stdlib HTTP, no extra package). With `XAI_MODEL` empty the server asks `GET /v1/models` which models the key can use and picks a fast chat model.
* **Rules**: if both fail or no key is set, the built-in planner runs the same pipeline. The response says `"via": "rules"` and the page labels it "rules"; it is never shown as AI-generated.
* Errors are classified (rate limit, quota, bad key, out of credits, timeout, network, server error, unusable output). Timeouts/5xx get one quick retry; rate limits and bad keys switch provider at once. A per-provider circuit breaker pauses a failing provider (45 s for a rate limit, 10 min for exhausted quota, 30 min for a bad key/credits) so later runs don't wait on it. All providers together get at most 85 s, inside the page's 100 s timeout.
* `/api/health` reports which providers are configured and available (never the keys). Every `/api/agent` answer carries `llm.provider`, `llm.model` and `llm.attempts` (what was tried and why it failed) for the execution receipt.
* Keys live only in the server environment (Render → Environment, or a local `.env`; see `.env.example`). They are scrubbed from any error text before logging or returning it.

Tests (mocked APIs, no credits spent): `pip install -r requirements-dev.txt && python -m pytest -q tests`

## What's new in v5
- **Everything is 3D (three.js).** The circuit is a 3D gate lattice; the hardware coupling map is a 3D chip whose qubit tokens physically hop past each other during each SWAP; the agent loop (Plan → Generate → Simulate → Analyze → Refine) is an orbit; results are 3D bar skylines whose colour is the phase of each amplitude; every qubit has its own Bloch sphere (the arrow shrinks when the qubit becomes entangled); mitigation, the noise lab and the QAOA angle landscape are 3D surfaces and charts; the intro and hero are 3D scenes. Every view can be dragged to rotate (double-click resets).
- **"In the 3D view" notes.** Every step of the agent console says, in plain words, what to watch in the 3D scenes.
- **Real-life mission: a factory digital twin that never goes blind.** Five wireless IoT gateways on machine cells (Press, Welding, Paint, CNC, Assembly) feed a factory's live digital twin and must share two radio channels; gateways that are close interfere when they share a channel, which drops packets and leaves the twin with stale data. This is weighted **Max-Cut** (NP-hard). The agent solves it with **QAOA** through the full Track 08 loop (details below).
- **Qiskit cross-check for the mission** (`POST /api/maxcut`): Qiskit Statevector, Qiskit's transpiler and Qiskit Aer re-run the agent's circuit; their numbers appear as an extra step.
- One shared WebGL renderer draws every scene (only visible scenes render, and resolution drops automatically if frames get slow), so it stays smooth on an ordinary laptop. Without WebGL the page falls back to the v4 2D drawings.

## Real-life mission: factory digital twin IoT channels (weighted Max-Cut with QAOA)

Why this problem: the event's sponsor, Intrino, builds digital twins and 3D Industry 4.0 platforms. A digital twin is only as good as its live data, so a channel plan that keeps every machine's gateway from colliding keeps the twin in sync and avoids blind spots in monitoring and predictive maintenance. The same Max-Cut model also splits machines into two maintenance shifts or robots into two work zones.
Prompt: *"Assign 5 wireless IoT gateways in a factory digital twin to 2 radio channels with the least interference (Max-Cut with QAOA) on a linear chip"* (or press **🏭 Real-life: factory IoT channels** in the console, or **Let the agent solve it** in the mission section).

| Loop stage | What the agent does | What you see in 3D |
|---|---|---|
| Plan | Reads the prompt, turns each gateway into a qubit (0 = channel A, 1 = channel B), shows why brute force explodes (2ⁿ plans) | 3D factory floor with gateways on machine cells and weighted interference links; 2ⁿ skyline |
| Generate | Builds QAOA (depth 1): H on every qubit, one CX·RZ(−γw)·CX block per link, RX(2β) mixers | Gate blocks drop onto the wires; bar colours (phases) change, then heights change |
| Simulate | Samples 4096 shots | Shots rain into the 32-plan histogram; best plans are green |
| Analyze | Hybrid loop: scans 651 (γ, β) pairs and climbs to the best angles (P(best plan) 0.17 → 0.40, random guessing is 0.06) | Angle landscape surface with the optimizer's path and a beacon on the peak |
| Refine | Places qubits on a 5-qubit line chip, finds 4 links with no wire, inserts SWAPs (naive: 9 SWAPs, 43 CNOTs), then searches 120 layouts × 41 orders of the commuting ZZ blocks: **43 → 28 CNOTs**, P(best plan) under noise 0.21 → 0.27 | Red arcs over missing wires, tokens hopping, SWAPs unfolding into CNOT boxes, candidate skyline |
| Verify | Lists all 32 plans classically and confirms the agent's answer is optimal (removes 15 of 17 interference); Qiskit + Aer cross-check in live mode | Gateways recoloured by channel, green links no longer interfere |

The section also has a hands-on 3D map (click a gateway to switch its channel and try to beat the agent), **γ/β sliders** to tune QAOA by hand, and the "brute-force answer" button.

**Honest scope.** At 5 gateways a laptop solves this instantly, and today's quantum computers do not beat the best classical methods on Max-Cut. That is exactly why the lab can verify the quantum answer. What it demonstrates is the full workflow (problem → circuit → hybrid tuning → hardware routing → CNOT reduction → verification) that has to work before larger plants can be tried on future hardware. Measured in this repo: the page's simulator and Qiskit Statevector agree on P(best plan) (0.399 vs 0.399), Qiskit's own transpiler also needs 28 CNOTs for that layout, and Aer's noisy P(best plan) is 0.272 against the page's 0.267.

## Original v4 overview
The lab answers natural-language prompts such as *"Create a 3-qubit GHZ state optimized for linear hardware connectivity"*.

It runs in two modes, and a badge above the agent console always says which one is on:

| | **Live mode** (Python server running) | **Offline mode** (just open `index.html`) |
|---|---|---|
| Reads your prompt | **Gemini** (Gemini API, function calling), or rules if no key is set | rules (or the optional in-browser LLM reader) |
| Writes / patches circuits | **Gemini**, every attempt checked with **Qiskit `Statevector`** | fixed recipes |
| SWAP routing | **Qiskit transpiler** (BasicSwap + SabreSwap, every layout) | the page's own shortest-path router |
| Rewrites searched | star, chain, tree **+ rewrites Gemini proposes** (rejected if not equivalent) | star, chain, tree |
| Noisy shots | **Qiskit Aer** `AerSimulator` + `NoiseModel` (depolarizing + readout) | the page's own simulator with random Pauli errors |
| Readout mitigation | flip rates **measured on Aer** with calibration circuits, then inverted | known flip rate, inverted |
| ZNE | CNOT folding ×1, ×3, ×5 **on Aer**, linear fit to zero | same, in the page |
| Mitigation choice | **Gemini picks** (with a reason), code computes every number | rules |
| QASM export | `qiskit.qasm2.dumps` | the page's own writer |

**Gemini proposes, code decides.** Gemini never gets the last word: every circuit it writes is re-checked with Qiskit, every rewrite must reach state fidelity 1.000 before it enters the search, and the accept/reject rule in the verifier is plain code.

## Run it in the cloud (no install)

On the repository's GitHub page, choose **Code → Codespaces → Create codespace**.

1. Click the badge above (you need a free GitHub account).
2. Wait 2 to 4 minutes the first time while Qiskit, Qiskit Aer and FastAPI install.
3. The lab opens in a new browser tab, served by the live Python backend. The badge above the agent console says **LIVE**.
   If it doesn't, open the **Ports** tab and click the globe icon next to port 8000. If port 8000 isn't listed, run `bash start.sh` in the terminal: it installs anything missing and starts the server (log: `/tmp/lab.log`).

To let Gemini drive the agent, add a Codespaces secret named `GEMINI_API_KEY` (GitHub → Settings → Codespaces → Secrets) and give this repository access to it. Without a key the lab still runs real Qiskit + Aer, with prompts read by rules. The key is never stored in the repository.

A `Dockerfile` is included to host a permanent public demo on Hugging Face Spaces (Docker SDK), Render or similar.

## Run it (live mode)

You need Python 3.11 or newer (Qiskit Aer has no wheels for 3.10).

New laptop? Read `START-HERE.txt` first (install Python with "Add python.exe to PATH" ticked, unzip, double-click `run_windows.bat`).

**Windows** (double-click or run in a terminal inside this folder):
```
run_windows.bat
```
**macOS / Linux:**
```
./run_mac_linux.sh
```
Both create a virtual environment, install `requirements.txt` (Qiskit 2.6.3, Qiskit Aer 0.18.4, FastAPI, Uvicorn, Google Gen AI SDK) and start the server. Then open **http://localhost:8000** (the Windows script opens it for you).

Manual steps, if you prefer:
```
python -m venv .venv
.venv\Scripts\activate          (Windows)   or   source .venv/bin/activate
pip install -r requirements.txt
uvicorn server.app:app --port 8000
```

### Turning Gemini on
Without credentials the live mode still runs real Qiskit + Aer, and the badge says "rules (no API key on the server)". To let Gemini drive the agent:

Get a free key at [Google AI Studio](https://aistudio.google.com/apikey), then set it before starting the server:

- **Codespaces:** add a Codespaces secret named `GEMINI_API_KEY` (see "Run it in the cloud" above), then rebuild or restart the codespace.
- **Windows** (Command Prompt, same window, then start the server): `set GEMINI_API_KEY=your-key-here`
- **macOS / Linux:** `export GEMINI_API_KEY=your-key-here`

Never paste the key into a file in this repository.

The key stays on the server (environment variable). It is never written into the page or sent to the browser.

Optional settings: `LLM_MODEL` (default `gemini-3.8-flash`), `LLM_EFFORT` (Gemini thinking level, default `medium`; `low` is faster), `AGENT_LLM=0` to force rules, `CORS_ORIGINS`.
You can also open `index.html` straight from disk while the server runs: it finds `http://localhost:8000` by itself (or pass `?backend=http://host:port`).

## What the live agent does
1. `set_task`: Gemini turns your sentence into a typed task (state, qubits, chip, goal, debug). Out-of-scope requests (e.g. Grover) are politely refused.
2. `test_circuit`: Gemini writes gates; Qiskit `Statevector` returns the state fidelity and outcomes. Gemini fixes its own mistakes until fidelity is 1.000. In debug mode it first inspects the broken circuit, then tests its patch.
3. `route_on_chip`: Qiskit's transpiler routes Gemini's circuit over every layout and both routers and reports CNOTs, depth and SWAPs.
4. `submit_report`: final circuit, rewrite ideas (e.g. a nearest-neighbour chain or a "middle-out" fan-out), a mitigation choice with a reason, and short notes for learners.
5. The server then runs the full pipeline on Qiskit + Aer and the page replays everything step by step: Gemini's real tool calls first (each with what Qiskit answered), then the routed circuit with Qiskit's actual SWAPs, the noisy Aer runs, the verifier, calibrated readout correction + ZNE, and the QASM.

Changing the noise settings re-runs Qiskit and Aer on Gemini's earlier answer without a new model call.

## Files
- `index.html`: the whole website (works alone, offline). three.js and the 3D layer are inlined into it by the build step below.
- `src/lab3d.js`: the 3D layer (all three.js scenes), exposed to the page as `window.Q3`.
- `tools/build.mjs`, `package.json`: `npm install && npm run build` bundles `src/lab3d.js` with three.js (esbuild) and inlines it into `index.html`. Only needed if you edit `src/lab3d.js`.
- `server/app.py`: FastAPI app: `GET /` serves the page, `GET /api/health`, `POST /api/agent`, `POST /api/maxcut` (mission cross-check).
- `server/agent.py`: the Gemini function-calling loop (Google Gen AI Python SDK `google-genai`, manual agentic loop, thinking level set by `LLM_EFFORT`) and the verification pipeline.
- `server/qcore.py`: Qiskit / Aer code: coupling maps, routing, exhaustive search, noise model, readout calibration and mitigation, ZNE folding, QASM export.
- `requirements.txt`, `run_windows.bat`, `run_mac_linux.sh`, `screenshots/`.

## What's inside the page
- **Animated intro**: a qubit on a Bloch sphere goes into superposition, splits into an entangled 3-qubit register, then the title "collapses" on measurement. Skippable (button, Esc or Enter); replay from the hero.
- **Agent console**: type a request in plain English. A live loop ring (Plan → Generate → Simulate → Analyze → Refine) tracks the agent while it:
  1. parses the prompt (the words it understood light up and become a JSON plan),
  2. writes the circuit gate by gate, with the statevector after each gate,
  3. simulates it ideally, places qubits on the chip, and flags CNOTs with no wire,
  4. inserts SWAPs one at a time (qubit tokens slide across the coupling map), then unfolds each SWAP into 3 CNOTs,
  5. simulates with noise and splits the error budget by source,
  6. searches every layout × three circuit shapes (star, chain, tree) and applies the best (CNOTs drop),
  7. verifies the gain in standard errors, picks error mitigation (readout correction and/or zero-noise extrapolation),
  8. exports OpenQASM 2.0 plus a JSON receipt of every run, seed and decision.
  Play, pause, step, step back, scrub and change speed or noise. Works for 2–5 qubits on line, ring and all-to-all chips, with a CNOT or depth objective.
- **Debug mode**: the agent gets a broken GHZ circuit (3 different bugs rotate), sees the wrong histogram, checks each qubit, traces the state gate by gate, tries every single-gate edit and patches the best, then routes it for hardware.
- **Learn**: drag-to-rotate Bloch sphere (H, X, Z, S, T, measure), entanglement step-through, prediction questions.
- **SWAP lab**: route a CNOT by hand on line, ring, grid and heavy-hex chips, then race the agent.
- **Workshop**: build any circuit (H, X, Z, S, T, CNOT, SWAP), see amplitudes, fit it to a chip with a layout search.
- **Noise lab**: success vs CNOT count, simulated points against the (1−p)^k estimate.

## v3.2 additions
- **Sound**: every effect is synthesized in the browser with Web Audio (no audio files): intro drone, superposition shimmer and measurement impact; gate blips (different for H, X, CNOT), SWAP whoosh, shot "rain" while sampling, error buzz, verifier stamp and chords, typing ticks in the trace. Toggle with the Sound button (remembered). The intro now starts with an "Initialise the lab" button, because browsers only allow sound after a click.
- **Process tracker**: a "Now running" bar shows the stage, the step number and the agent's sub-tasks (for example: breadth-first search for a path → choose next wire → update layout table), each ticking with a progress bar before the result appears.
- **Spotlight**: panels that are about to change glow and show "working…", the rest dim; a light packet flies from the loop ring to each updated panel; a countdown bar shows when autoplay moves on.
- **Behind-the-scenes animations**: a scan line sweeps the circuit while CNOTs are checked, the path search pulses node by node on the chip, shots stream into the histogram with a live counter, the candidate counter ticks to the total before the winner lights up, and the verifier stamp lands with sound.
- **Roomier layout**: full-width circuit, then loop/chip/results, then explanation + trace; controls grouped (Playback, Settings, Audio, Timeline); lab controls grouped into labelled sections with more spacing. No features were removed.

## v4 additions
- **Live backend** as described above, with a LIVE / OFFLINE badge, a "use the live backend" switch, and a waiting screen (Gemini, Qiskit and Aer nodes with packets orbiting, elapsed seconds, the planned order of work, and a "Cancel and run offline" button). If the server is missing, slow or fails, the page falls back to offline mode and the trace says why.
- **Gemini's steps in the console**: each real tool call becomes a step ("Gemini calls test_circuit · try 2"), with Gemini's own words quoted, the circuit it wrote drawn, and Qiskit's answer in the trace. Steps by Gemini are tagged "· Gemini" in the stage pill.
- **Follow the process**: pressing Run (or a "Show me" button, or an example prompt) scrolls straight to the running process. The "Now running" bar stays pinned at the top while the console plays, and each step brings the panel that is changing into view, so nothing happens off-screen. If you scroll yourself, it stops following for a few seconds. The SWAP lab, Workshop and Noise lab buttons also scroll to their result.
- **Louder, re-themed sound**: about twice as loud, with a volume slider (Audio group under the console). New palette made for a quantum lab: crystalline FM bells for gates (H rises into superposition, X is a hard flip, CNOT sounds control then target, left to right in stereo), glass "photon detector" clicks for shots, crossing sine glides for SWAPs, a pentatonic chime for success, a low dissonant bell for errors, and a cryostat pulse-tube hum while the live backend works.

## Honest limits
- Nothing runs on quantum hardware. Live mode uses Qiskit Aer, which is a simulator; offline mode uses the page's own simulator.
- The Gemini path was tested with a scripted stand-in for Gemini (real `google-genai` response objects, to exercise the full tool loop and the fallbacks). It has **not** been run against the real Gemini API yet, because no key was available. If a call fails, the page says so and runs on rules.
- Gemini usually needs 20–60 s per request (several tool calls). `LLM_EFFORT=low` makes it faster.
- The Aer noise model has no idle or decoherence errors, so lower depth barely changes simulated success (the console says so when it matters).
- Search is exhaustive up to 5 qubits. Qiskit's "lookahead" router is left out because it hung on some inputs in Qiskit 2.6.
- Fixed seeds: the same settings reproduce the same numbers.

Fonts: Tektur, Chakra Petch, Martian Mono (SIL Open Font License), embedded as base64.

## Screenshots
All in `screenshots/` (taken from this build, live mode without a Gemini key): `01`–`03` intro and hero, `04`–`05` the mission section, `06`–`10` the GHZ agent run (entangling gate, SWAP insertion, SWAP unfolded, refined circuit with fewer CNOTs, mitigation), `11`–`16` the mission run (phase layer, angle landscape, missing wires, layout search, verified answer, Qiskit cross-check), `17`–`21` the Bloch sphere, entanglement lab, SWAP lab, workshop and noise surface.

## License
Apache License 2.0. See [LICENSE](LICENSE).
