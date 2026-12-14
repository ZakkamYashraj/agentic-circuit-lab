"""LLM provider layer: Gemini (primary) -> Grok (secondary) -> deterministic rules (always available).

The rest of the backend asks for "an agent run" and gets back which provider produced it, or a clear
record of why each provider was skipped. Nothing here ever decides whether a circuit is accepted:
Qiskit checks every claim a model makes (see agent.py).

Environment (all optional; with no keys the app runs on the deterministic rules):
  GEMINI_API_KEY        Google AI Studio key (GOOGLE_API_KEY also accepted)
  GEMINI_MODEL          Gemini model id (LLM_MODEL also accepted, for older deployments)
  XAI_API_KEY           xAI key for Grok
  XAI_MODEL             Grok model id; empty or "auto" picks a fast chat model from GET /v1/models
  XAI_BASE_URL          default https://api.x.ai/v1
  LLM_PRIMARY_PROVIDER  default "gemini"
  LLM_FALLBACK_PROVIDER default "grok"   ("none" to disable)
  AGENT_LLM=0           turn every model off (rules only)
Keys are read from the environment only and are never logged or returned by the API.
"""
from __future__ import annotations

import json
import logging
import os
import socket
import threading
import time
import urllib.error
import urllib.request

log = logging.getLogger("acl.providers")

NAMES = {"gemini": "Gemini", "grok": "Grok"}


# ------------------------------------------------------------------ config
def gemini_key() -> str | None:
    return (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip() or None


def gemini_model() -> str:
    return (os.environ.get("GEMINI_MODEL") or os.environ.get("LLM_MODEL") or "gemini-3.8-flash").strip()


def xai_key() -> str | None:
    return (os.environ.get("XAI_API_KEY") or "").strip() or None


def xai_base() -> str:
    return (os.environ.get("XAI_BASE_URL") or "https://api.x.ai/v1").rstrip("/")


def order() -> list[str]:
    """Providers to try, in order, without duplicates or unknown names."""
    if os.environ.get("AGENT_LLM", "").strip() == "0":
        return []
    out = []
    for k in ((os.environ.get("LLM_PRIMARY_PROVIDER") or "gemini"), (os.environ.get("LLM_FALLBACK_PROVIDER") or "grok")):
        k = k.strip().lower()
        if k in NAMES and k not in out:
            out.append(k)
    return out


def configured(p: str) -> tuple[bool, str]:
    if p == "gemini":
        try:
            from google import genai  # noqa: F401
        except ImportError:
            return False, "google-genai package not installed"
        return (True, "") if gemini_key() else (False, "no GEMINI_API_KEY set")
    if p == "grok":
        return (True, "") if xai_key() else (False, "no XAI_API_KEY set")
    return False, "unknown provider"


# ------------------------------------------------------------------ errors
class ProviderError(Exception):
    """kind: rate_limit | quota | auth | credits | timeout | network | server | bad_output | bad_request | model | other"""

    def __init__(self, kind: str, message: str, status: int | None = None):
        super().__init__(message)
        self.kind, self.status = kind, status


RETRYABLE = {"timeout", "network", "server"}   # worth one quick retry on the same provider
COOLDOWN = {                                     # seconds the circuit breaker keeps a provider off after this kind of failure
    "rate_limit": 45, "quota": 600, "credits": 1800, "auth": 1800, "model": 600,
    "server": 30, "timeout": 30, "network": 20, "bad_output": 0, "bad_request": 0, "other": 0,
}
EXPLAIN = {
    "rate_limit": "rate limited (HTTP 429)", "quota": "quota exhausted", "credits": "out of API credits",
    "auth": "API key rejected", "timeout": "timed out", "network": "network error", "server": "provider server error",
    "bad_output": "returned unusable output", "bad_request": "rejected the request", "model": "model not available", "other": "failed",
}


def _scrub(msg: str) -> str:
    """Never let a key reach logs or API responses, even if a provider echoes it."""
    for k in (gemini_key(), xai_key()):
        if k:
            msg = msg.replace(k, "***")
    return msg[:200]


def classify_http(status: int | None, body: str) -> str:
    b = (body or "").lower()
    if status == 429:
        # Gemini says "quota" even for per-minute limits; only a daily/billing limit is a long outage.
        if "per day" in b or "perday" in b or "daily" in b or "billing" in b or "credit" in b:
            return "quota"
        return "rate_limit"
    if status in (401, 403):
        if "credit" in b or "billing" in b or "balance" in b:
            return "credits"
        return "auth"
    if status == 402:
        return "credits"
    if status == 404:
        return "model"
    if status in (400, 422):
        if "model" in b and ("not found" in b or "does not exist" in b or "invalid" in b):
            return "model"
        if "api key" in b or "api_key" in b:
            return "auth"
        return "bad_request"
    if status == 408:
        return "timeout"
    if status is not None and status >= 500:
        return "server"
    return "other"


def classify(e: BaseException) -> ProviderError:
    """Map any exception from either SDK/HTTP path onto one ProviderError kind."""
    if isinstance(e, ProviderError):
        return e
    code = getattr(e, "code", None) or getattr(e, "status_code", None)
    if isinstance(code, int):  # google-genai APIError carries .code and .message
        return ProviderError(classify_http(code, f"{getattr(e, 'status', '')} {getattr(e, 'message', '')} {e}"), _scrub(str(e)), code)
    if isinstance(e, (TimeoutError, socket.timeout)) or "timed out" in str(e).lower() or "timeout" in type(e).__name__.lower():
        return ProviderError("timeout", _scrub(str(e) or "timed out"))
    if isinstance(e, (urllib.error.URLError, ConnectionError, OSError)) or "connect" in type(e).__name__.lower():
        return ProviderError("network", _scrub(str(e)))
    if isinstance(e, (json.JSONDecodeError, KeyError, IndexError)):
        return ProviderError("bad_output", _scrub(f"{type(e).__name__}: {e}"))
    return ProviderError("other", _scrub(f"{type(e).__name__}: {e}"))


# ------------------------------------------------------------------ health / circuit breaker
class _Health:
    def __init__(self):
        self.lock = threading.Lock()
        self.s = {p: {"open_until": 0.0, "fails": 0, "last_kind": None, "last_error": None, "last_ok": None, "ok": 0, "failed": 0} for p in NAMES}

    def available(self, p: str) -> tuple[bool, str]:
        with self.lock:
            st = self.s[p]
            left = st["open_until"] - time.time()
            if left > 0:
                return False, f"paused for {int(left)} s after: {EXPLAIN.get(st['last_kind'], 'failure')}"
            return True, ""

    def ok(self, p: str):
        with self.lock:
            st = self.s[p]
            st.update(open_until=0.0, fails=0, last_ok=time.time())
            st["ok"] += 1

    def fail(self, p: str, err: ProviderError):
        with self.lock:
            st = self.s[p]
            st["fails"] += 1
            st["failed"] += 1
            st["last_kind"], st["last_error"] = err.kind, str(err)[:160]
            cd = COOLDOWN.get(err.kind, 0)
            if err.kind in ("server", "timeout", "network") and st["fails"] < 2:
                cd = 0  # one transient failure does not trip the breaker
            if cd:
                st["open_until"] = time.time() + cd

    def snapshot(self) -> dict:
        with self.lock:
            now = time.time()
            return {p: {"paused_s": max(0, int(v["open_until"] - now)), "last_error_kind": v["last_kind"],
                        "ok_runs": v["ok"], "failed_runs": v["failed"]} for p, v in self.s.items()}


HEALTH = _Health()


def status() -> dict:
    """For /api/health: what is configured, in which order, and whether each is currently usable. No secrets."""
    prov = []
    for p in order():
        c, why = configured(p)
        a, why2 = HEALTH.available(p) if c else (False, why)
        prov.append({"id": p, "name": NAMES[p], "configured": c, "available": a, "why": None if a else (why or why2),
                     "model": (gemini_model() if p == "gemini" else (os.environ.get("XAI_MODEL") or "auto")) if c else None})
    return {"order": [x["id"] for x in prov], "providers": prov, "health": HEALTH.snapshot(), "fallback": "deterministic rules"}


# ------------------------------------------------------------------ xAI (Grok) over its OpenAI-compatible REST API (stdlib only)
_XAI_MODEL_CACHE: dict = {}


def _xai_request(method: str, path: str, body: dict | None, timeout: float) -> dict:
    req = urllib.request.Request(xai_base() + path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": f"Bearer {xai_key()}", "Content-Type": "application/json",
                                          "User-Agent": "agentic-circuit-lab/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=max(3.0, timeout)) as r:
            raw = r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        try:
            txt = e.read().decode("utf-8", "replace")
        except Exception:  # noqa: BLE001 - body is only used to classify the error
            txt = ""
        raise ProviderError(classify_http(e.code, txt), _scrub(f"HTTP {e.code}: {txt[:160]}"), e.code) from None
    except (TimeoutError, socket.timeout):
        raise ProviderError("timeout", "xAI request timed out") from None
    except urllib.error.URLError as e:
        raise ProviderError("timeout" if "timed out" in str(e.reason) else "network", _scrub(f"xAI unreachable: {e.reason}")) from None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        raise ProviderError("bad_output", "xAI returned non-JSON") from None


def xai_model(timeout: float = 10) -> str:
    """XAI_MODEL if set; otherwise ask the API which models this key can use and pick a fast text model."""
    m = (os.environ.get("XAI_MODEL") or "").strip()
    if m and m.lower() != "auto":
        return m
    if "id" in _XAI_MODEL_CACHE and time.time() - _XAI_MODEL_CACHE["t"] < 3600:
        return _XAI_MODEL_CACHE["id"]
    d = _xai_request("GET", "/models", None, timeout)
    ids = [x.get("id", "") for x in d.get("data", []) if isinstance(x, dict)]
    text = [i for i in ids if i and not any(w in i for w in ("image", "imagine", "vision", "video", "embed", "tts", "voice"))]
    if not text:
        raise ProviderError("model", "no chat model available to this xAI key")

    def rank(i):  # prefer fast, non-reasoning, newest-looking ids
        return (("fast" in i) * 4 + ("non-reasoning" in i) * 2 + ("mini" in i) * 1, i)

    pick = sorted(text, key=rank, reverse=True)[0]
    _XAI_MODEL_CACHE.update(id=pick, t=time.time())
    log.info("xai model auto-selected: %s (from %d models)", pick, len(ids))
    return pick


def xai_chat(model: str, messages: list[dict], tools: list[dict], timeout: float) -> dict:
    body = {"model": model, "messages": messages, "tools": tools, "tool_choice": "auto", "temperature": 0.2, "max_tokens": 4000}
    return _xai_request("POST", "/chat/completions", body, timeout)
