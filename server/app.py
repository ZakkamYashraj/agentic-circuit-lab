"""FastAPI server: serves the page and the live agent API.

Run:  uvicorn server.app:app --port 8000      then open http://localhost:8000
"""
from __future__ import annotations

import logging
import os
import threading
import time
from collections import defaultdict, deque
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from . import agent, providers, qcore

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"),
                    format="%(asctime)s %(levelname)s %(name)s %(message)s")
logging.getLogger("qiskit").setLevel(logging.WARNING)  # the transpiler logs every pass at INFO
log = logging.getLogger("acl.app")

ROOT = Path(__file__).resolve().parent.parent
app = FastAPI(title="Agentic Circuit Lab — live backend")


# ---- simple per-IP rate limit for the expensive endpoints (no accounts needed: judges keep open access)
_RL_LOCK, _RL = threading.Lock(), defaultdict(deque)
RL_MAX, RL_WINDOW = int(os.environ.get("RATE_LIMIT_MAX", "30")), 300.0


def _client_ip(req: Request) -> str:
    fwd = req.headers.get("x-forwarded-for", "")
    return (fwd.split(",")[0].strip() if fwd else (req.client.host if req.client else "?"))[:64]


def _rate_limit(req: Request):
    now, ip = time.time(), _client_ip(req)
    with _RL_LOCK:
        q = _RL[ip]
        while q and now - q[0] > RL_WINDOW:
            q.popleft()
        if len(q) >= RL_MAX:
            raise HTTPException(429, f"too many runs from this address; try again in {int(RL_WINDOW - (now - q[0]))} s")
        q.append(now)


@app.middleware("http")
async def _limit_body(request: Request, call_next):
    if int(request.headers.get("content-length") or 0) > 256_000:
        return JSONResponse(status_code=413, content={"detail": "request too large"})
    return await call_next(request)


@app.exception_handler(Exception)
async def _unhandled(request: Request, exc: Exception):
    # Log the details on the server; give the browser a short message without paths or stack traces.
    log.exception("unhandled error on %s", request.url.path)
    return JSONResponse(status_code=500, content={"detail": f"server error ({type(exc).__name__}); the page will fall back to its own simulator"})
# The page may also be opened from file:// or another port; it only ever calls these two endpoints.
app.add_middleware(CORSMiddleware, allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
                   allow_methods=["GET", "POST"], allow_headers=["content-type"])


class Gate(BaseModel):
    t: str
    q: list[int]


class AgentReq(BaseModel):
    prompt: str = Field(max_length=500)
    rules: dict | None = None          # the page's own offline reading of the prompt (fallback)
    noise: dict = Field(default_factory=lambda: {"p1": .001, "p2": .02, "ro": .02})
    shots: int = 4096
    bug: list[Gate] | None = Field(default=None, max_length=60)  # debug bench: the broken circuit
    seed: int = 1000
    replay: dict | None = None         # the LLM's earlier answer, to re-run Qiskit/Aer with new noise
    llm: bool = True                   # false: Qiskit + Aer only, no LLM call


@app.get("/api/health")
def health():
    ok, why = agent.llm_available()
    st = providers.status()
    usable = [p for p in st["providers"] if p["configured"]]
    first = usable[0] if usable else None
    label = " → ".join(f"{p['name']}" + ("" if p["available"] else " (paused)") for p in usable) + (" → rules" if usable else "")
    return {"ok": True, "versions": qcore.VERSIONS,
            "llm": {"enabled": ok, "provider": first["id"] if first else None, "name": first["name"] if first else None,
                    "model": first["model"] if first else None, "label": label or None,
                    "effort": agent.EFFORT if first and first["id"] == "gemini" else None,
                    "why": None if ok else why, "providers": st["providers"], "fallback": st["fallback"]}}


@app.post("/api/agent")
async def run_agent(req: AgentReq, request: Request):
    _rate_limit(request)
    t0 = time.time()
    try:
        bug = [g.model_dump() for g in req.bug] if req.bug else None
        out = await run_in_threadpool(agent.solve, req.prompt, req.rules, req.noise, req.shots, bug, req.seed, req.replay, req.llm)
        log.info("agent run ok=%s via=%s seconds=%.1f", out.get("ok"), out.get("via"), time.time() - t0)
        return out
    except ValueError as e:
        log.info("agent run rejected: %s", str(e)[:160])
        raise HTTPException(400, str(e)[:300])


class MaxCutReq(BaseModel):
    edges: list[list[int]] = Field(max_length=20)
    gamma: float
    beta: float
    chip: str = "line"
    gates: list[dict] = Field(max_length=120)
    final: list[int]
    noise: dict = Field(default_factory=lambda: {"p1": .001, "p2": .02, "ro": .02})
    shots: int = 4096


@app.post("/api/maxcut")
async def maxcut(req: MaxCutReq, request: Request):
    """Real-life mission: re-check the page's QAOA circuit on Qiskit Statevector, Qiskit's transpiler and Qiskit Aer."""
    _rate_limit(request)
    try:
        n = 1 + max(max(a, b) for a, b, _ in req.edges)
        if not 2 <= n <= 6 or any(len(e) != 3 or e[2] < 0 or e[2] > 10 or e[0] == e[1] for e in req.edges):
            raise ValueError("edges must be [a, b, weight] on 2-6 nodes, weights 0..10")
        if sorted(req.final) != list(range(n)):
            raise ValueError("final must be a permutation of the qubits")
        if req.chip not in ("line", "ring", "full"):
            raise ValueError("unknown chip")
        gates = qcore.validate_gates(req.gates, n, allow_swap=True, max_len=120, allow_rot=True)
        noise = {k: min(max(float(req.noise.get(k, 0)), 0.0), 0.2) for k in ("p1", "p2", "ro")}
        shots = min(max(int(req.shots), 100), 8192)
        return await run_in_threadpool(qcore.maxcut_check, req.edges, n, req.gamma, req.beta, req.chip, gates, req.final, noise, shots)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/")
def index():
    return FileResponse(ROOT / "index.html")
