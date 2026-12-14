"""Real Qiskit core for Agentic Circuit Lab.

Everything here runs on Qiskit (transpiler, Statevector) and Qiskit Aer (noisy shots).
Circuits travel as small JSON gate lists so the browser can animate them:
    {"t": "h"|"x"|"y"|"z"|"s"|"t"|"cx"|"sw", "q": [qubit, ...]}
"sw" is a SWAP inserted by routing. Physical circuits use chip qubit numbers.

Counts returned to the browser are *logical*: integer key i has bit l set when
logical qubit l read 1 (Qiskit bitstrings have clbit 0 on the right, so int(key, 2)
already gives that when logical qubit l is measured into clbit l).
"""
from __future__ import annotations

import itertools
import math
import time

import numpy as np
import qiskit
import qiskit_aer
from qiskit import ClassicalRegister, QuantumCircuit, qasm2, transpile
from qiskit.quantum_info import Statevector
from qiskit.transpiler import CouplingMap
from qiskit_aer import AerSimulator
from qiskit_aer.noise import NoiseModel, ReadoutError, depolarizing_error

ONE_Q = ("h", "x", "y", "z", "s", "t")
ROT = ("rz", "rx")  # rotations with an angle "a" (used by the QAOA mission)
BASIS_WITH_SWAP = list(ONE_Q) + ["cx", "swap"]
ROUTERS = ("basic", "sabre")  # "lookahead" hung on some inputs in Qiskit 2.6, so it is left out
VERSIONS = {"qiskit": qiskit.__version__, "qiskit_aer": qiskit_aer.__version__}


# ---------------------------------------------------------------- chips
def topo_edges(kind: str, n: int) -> list[tuple[int, int]]:
    """Same coupling maps the browser draws (see topo() in the page)."""
    if kind == "line":
        return [(i - 1, i) for i in range(1, n)]
    if kind == "ring":
        return [(0, 1)] if n == 2 else [(i, (i + 1) % n) for i in range(n)]
    if kind == "full":
        return [(j, i) for i in range(n) for j in range(i)]
    raise ValueError(f"unknown chip {kind!r}")


def coupling(kind: str, n: int) -> CouplingMap:
    cm = CouplingMap([list(e) for e in topo_edges(kind, n)])
    cm.make_symmetric()
    return cm


# ---------------------------------------------------------------- gate lists
def validate_gates(gates, n: int, allow_swap: bool = False, max_len: int = 40, allow_rot: bool = False) -> list[dict]:
    """Clean and check an untrusted gate list (from the browser or the LLM)."""
    if not isinstance(gates, list) or not gates:
        raise ValueError("gates must be a non-empty list")
    if len(gates) > max_len:
        raise ValueError(f"too many gates ({len(gates)} > {max_len})")
    out = []
    ok = set(ONE_Q) | {"cx"} | ({"sw"} if allow_swap else set()) | (set(ROT) if allow_rot else set())
    for i, g in enumerate(gates):
        if not isinstance(g, dict):
            raise ValueError(f"gate {i + 1} is not an object")
        t = str(g.get("t", "")).lower()
        if t == "cnot":
            t = "cx"
        q = g.get("q")
        if t not in ok:
            raise ValueError(f"gate {i + 1}: unsupported gate {t!r} (use {sorted(ok)})")
        if not isinstance(q, list) or not all(isinstance(x, int) and not isinstance(x, bool) for x in q):
            raise ValueError(f"gate {i + 1}: q must be a list of integers")
        need = 2 if t in ("cx", "sw") else 1
        if len(q) != need:
            raise ValueError(f"gate {i + 1}: {t} needs {need} qubit(s)")
        if any(x < 0 or x >= n for x in q):
            raise ValueError(f"gate {i + 1}: qubit out of range 0..{n - 1}")
        if need == 2 and q[0] == q[1]:
            raise ValueError(f"gate {i + 1}: control and target must differ")
        g2 = {"t": t, "q": list(q)}
        if t in ROT:
            a = g.get("a")
            if not isinstance(a, (int, float)) or isinstance(a, bool) or not math.isfinite(a) or abs(a) > 100:
                raise ValueError(f"gate {i + 1}: {t} needs a finite angle 'a'")
            g2["a"] = float(a)
        out.append(g2)
    return out


def to_qc(gates: list[dict], n: int, fold: int = 1) -> QuantumCircuit:
    """Gate list -> QuantumCircuit. SWAPs become 3 CNOTs (the chip only speaks CNOT).
    fold=k repeats every CNOT k times (k odd) for zero-noise extrapolation."""
    qc = QuantumCircuit(n)
    for g in gates:
        t, q = g["t"], g["q"]
        if t == "sw":
            for a, b in ((0, 1), (1, 0), (0, 1)):
                for _ in range(fold):
                    qc.cx(q[a], q[b])
        elif t == "cx":
            for _ in range(fold):
                qc.cx(q[0], q[1])
        elif t in ROT:
            getattr(qc, t)(g["a"], q[0])
        else:
            getattr(qc, t)(q[0])
    return qc


def cost(gates: list[dict]) -> dict:
    qc = to_qc(gates, 1 + max(max(g["q"]) for g in gates))
    ops = qc.count_ops()
    return {"cx": int(ops.get("cx", 0)), "depth": int(qc.depth()), "sw": sum(g["t"] == "sw" for g in gates)}


def ghz_target(n: int) -> np.ndarray:
    v = np.zeros(2 ** n)
    v[0] = v[-1] = 0.5
    return v


def ideal_probs(gates: list[dict], n: int) -> np.ndarray:
    return Statevector.from_instruction(to_qc(gates, n)).probabilities()


def state_check(gates: list[dict], n: int) -> dict:
    """Exact (Statevector) check of a logical circuit against the GHZ target."""
    sv = Statevector.from_instruction(to_qc(gates, n))
    tgt = np.zeros(2 ** n, dtype=complex)
    tgt[0] = tgt[-1] = 1 / math.sqrt(2)
    fid = float(abs(np.vdot(tgt, sv.data)) ** 2)
    p = sv.probabilities()
    top = sorted(((float(p[i]), i) for i in range(len(p)) if p[i] > 1e-9), reverse=True)[:6]
    return {
        "state_fidelity": round(fid, 6),
        "correct": fid > 0.999,
        "outcomes": {format(i, f"0{n}b")[::-1]: round(pp, 4) for pp, i in top},  # read q0 first
        "note": "outcome labels read q0 first (left) to q%d (right)" % (n - 1),
    }


# ---------------------------------------------------------------- routing (Qiskit transpiler)
def route(gates: list[dict], n: int, chip: str, layout: list[int], method: str = "basic", seed: int = 7) -> dict:
    """Map a logical circuit onto the chip with Qiskit's router. SWAPs are kept as SWAPs so the
    page can animate them; final[l] is the chip qubit that holds logical qubit l at the end."""
    tq = transpile(
        to_qc(gates, n), coupling_map=coupling(chip, n), initial_layout=list(layout),
        routing_method=method, optimization_level=0, basis_gates=BASIS_WITH_SWAP, seed_transpiler=seed,
    )
    out = []
    for ins in tq.data:
        name = ins.operation.name
        qs = [tq.find_bit(q).index for q in ins.qubits]
        if name == "swap":
            out.append({"t": "sw", "q": qs})
        elif name in ONE_Q or name == "cx":
            out.append({"t": name, "q": qs})
        elif name == "barrier":
            continue
        else:  # should not happen with this basis
            raise RuntimeError(f"unexpected gate {name} after transpile")
    final = [int(x) for x in tq.layout.final_index_layout()] if tq.layout else list(layout)
    return {"g": out, "final": final, "layout": list(layout), "method": method, **cost(out)}


def shapes(n: int, state: str) -> dict[str, list[dict]]:
    if state == "Bell" or n == 2:
        return {"bell": [{"t": "h", "q": [0]}, {"t": "cx", "q": [0, 1]}]}
    star = [{"t": "h", "q": [0]}] + [{"t": "cx", "q": [0, i]} for i in range(1, n)]
    chain = [{"t": "h", "q": [0]}] + [{"t": "cx", "q": [i - 1, i]} for i in range(1, n)]
    tree, have, nxt = [{"t": "h", "q": [0]}], [0], 1
    while nxt < n:
        add = []
        for c in have:
            if nxt >= n:
                break
            tree.append({"t": "cx", "q": [c, nxt]})
            add.append(nxt)
            nxt += 1
        have += add
    return {"star": star, "chain": chain, "tree": tree}


def search(cands: dict[str, list[dict]], n: int, chip: str, goal: str, routers=ROUTERS) -> dict:
    """Exhaustive search: every circuit shape x every initial layout x every Qiskit router."""
    t0 = time.time()
    rows, seen = [], set()
    for name, g in cands.items():
        for L in itertools.permutations(range(n)):
            for m in routers:
                r = route(g, n, chip, list(L), m)
                sig = (name, tuple(L), tuple((x["t"], tuple(x["q"])) for x in r["g"]))
                if sig in seen:
                    continue
                seen.add(sig)
                rows.append({"s": name, **r})
    key = (lambda c: (c["depth"], c["cx"])) if goal == "depth" else (lambda c: (c["cx"], c["depth"]))
    rows.sort(key=lambda c: (*key(c), c["s"] != "star", ROUTERS.index(c["method"])))
    return {"rows": rows, "tried": len(rows), "seconds": round(time.time() - t0, 2)}


# ---------------------------------------------------------------- noisy execution (Aer)
def noise_model(p1: float, p2: float, ro: float, n: int) -> NoiseModel:
    nm = NoiseModel()
    if p1 > 0:
        nm.add_all_qubit_quantum_error(depolarizing_error(p1, 1), list(ONE_Q) + list(ROT))
    if p2 > 0:
        nm.add_all_qubit_quantum_error(depolarizing_error(p2, 2), ["cx"])
    if ro > 0:
        for q in range(n):
            nm.add_readout_error(ReadoutError([[1 - ro, ro], [ro, 1 - ro]]), [q])
    return nm


def measured(qc: QuantumCircuit, final: list[int]) -> QuantumCircuit:
    m = qc.copy()
    m.add_register(ClassicalRegister(len(final), "c"))
    for l, p in enumerate(final):
        m.measure(p, l)  # logical qubit l (now on chip qubit p) -> clbit l
    return m


def run(gates: list[dict], n: int, final: list[int], noise: dict, shots: int, seed: int, fold: int = 1) -> dict:
    """Execute on AerSimulator. Returns logical counts {int: count}."""
    nm = noise_model(noise["p1"], noise["p2"], noise["ro"], n) if noise else None
    sim = AerSimulator(noise_model=nm, seed_simulator=seed)
    res = sim.run(measured(to_qc(gates, n, fold), final), shots=shots).result().get_counts()
    return {int(k.replace(" ", ""), 2): int(v) for k, v in res.items()}


def ghz_stats(c: dict, n: int) -> dict:
    t = sum(c.values())
    p = (c.get(0, 0) + c.get(2 ** n - 1, 0)) / t
    return {"p": p, "se": math.sqrt(p * (1 - p) / t)}


def calibrate_readout(n: int, noise: dict, shots: int, seed: int) -> list[dict]:
    """Two Aer calibration circuits (all-0 and all-1) give each qubit's flip rates."""
    c0 = run([], n, list(range(n)), noise, shots, seed)  # nothing prepared: all zeros
    c1 = run([{"t": "x", "q": [q]} for q in range(n)], n, list(range(n)), {**noise, "p1": 0}, shots, seed + 1)
    t0, t1 = sum(c0.values()), sum(c1.values())
    out = []
    for q in range(n):
        e01 = sum(v for k, v in c0.items() if (k >> q) & 1) / t0  # prepared 0, read 1
        e10 = sum(v for k, v in c1.items() if not (k >> q) & 1) / t1  # prepared 1, read 0
        out.append({"q": q, "p01": round(e01, 4), "p10": round(e10, 4)})
    return out


def mitigate_readout(c: dict, n: int, cal: list[dict]) -> np.ndarray:
    """Invert the tensored per-qubit confusion matrices, clip negatives, renormalise."""
    t = sum(c.values())
    v = np.zeros(2 ** n)
    for k, x in c.items():
        v[k] = x / t
    v = v.reshape([2] * n)  # axis n-1-q is qubit q (C order: last axis = lowest bit)
    for q, e in enumerate(cal):
        A = np.array([[1 - e["p01"], e["p10"]], [e["p01"], 1 - e["p10"]]])
        v = np.moveaxis(np.tensordot(np.linalg.inv(A), v, axes=([1], [n - 1 - q])), 0, n - 1 - q)
    v = np.clip(v.reshape(-1), 0, None)
    return v / v.sum()


def qasm(gates: list[dict], n: int, final: list[int], layout: list[int], header: str) -> str:
    qc = to_qc(gates, n)
    body = qasm2.dumps(measured(qc, final))
    head, rest = body.split("\n", 2)[:2], body.split("\n", 2)[2]
    lines = [*head,
             f"// {header}",
             f"// exported by Qiskit {qiskit.__version__} qasm2.dumps; SWAPs already unfolded to 3 CNOTs",
             "// initial layout: " + ", ".join(f"q{l}->phys {p}" for l, p in enumerate(layout)),
             "// final layout:   " + ", ".join(f"q{l}->phys {p}" for l, p in enumerate(final)),
             rest]
    return "\n".join(lines)


# ---------------------------------------------------------------- real-life mission: weighted Max-Cut with QAOA (p = 1)
def qaoa_circuit(edges: list[list[int]], n: int, gamma: float, beta: float) -> QuantumCircuit:
    """H on every qubit, exp(+i*gamma*w*ZZ/2) per link (CX, RZ(-gamma*w), CX), then RX(2*beta) on every qubit."""
    qc = QuantumCircuit(n)
    qc.h(range(n))
    for a, b, w in edges:
        qc.cx(a, b)
        qc.rz(-gamma * w, b)
        qc.cx(a, b)
    for q in range(n):
        qc.rx(2 * beta, q)
    return qc


def maxcut_check(edges, n: int, gamma: float, beta: float, chip: str, gates: list[dict], final: list[int],
                 noise: dict, shots: int, seed: int = 4242) -> dict:
    cut = [sum(w for a, b, w in edges if ((i >> a) & 1) != ((i >> b) & 1)) for i in range(2 ** n)]
    best = max(cut)
    opt = [i for i in range(2 ** n) if cut[i] == best]
    logical = qaoa_circuit(edges, n, gamma, beta)
    p = Statevector.from_instruction(logical).probabilities()  # index bit l = qubit l, same as the page
    t = transpile(logical, coupling_map=coupling(chip, n), basis_gates=["cx", "rz", "rx", "h"], optimization_level=1, seed_transpiler=7)
    ops = t.count_ops()
    counts = run(gates, n, final, noise, shots, seed)
    top = max(counts, key=counts.get)                      # most frequent bitstring in the noisy shots
    best_obs = max(counts, key=lambda i: (cut[i], counts[i]))  # best cut value among bitstrings actually observed
    bits = lambda i: "".join(str((i >> q) & 1) for q in range(n))
    return {
        "versions": VERSIONS, "best_cut": best, "optimal": opt,
        "p_best_ideal": float(sum(p[i] for i in opt)),
        "expected_cut_ideal": float(sum(p[i] * cut[i] for i in range(2 ** n))),
        "transpiled": {"cx": int(ops.get("cx", 0)), "depth": int(t.depth())},
        "counts_noisy": {str(k): v for k, v in counts.items()},
        "p_best_noisy": sum(counts.get(i, 0) for i in opt) / shots,
        "top_plan": bits(top), "top_cut": cut[top],
        "best_observed_plan": bits(best_obs), "best_observed_cut": cut[best_obs],
        "expected_cut_noisy": sum(cut[i] * c for i, c in counts.items()) / shots,
        "optimal_plans": [bits(i) for i in opt],
        "definitions": {
            "best_cut": "optimum from exact classical enumeration of all 2^n partitions (the reference answer)",
            "top_plan": "most frequent bitstring in the noisy Aer shots",
            "best_observed_plan": "highest-cut bitstring among those observed in the noisy shots",
            "expected_cut_ideal": "probability-weighted mean cut of the ideal QAOA state (Qiskit Statevector)",
            "expected_cut_noisy": "mean cut over the noisy Aer shots",
            "simulation": "Qiskit Aer noise-model simulation (depolarizing + readout); not quantum hardware",
            "note": "a 5-node example is educational; it is not evidence of quantum advantage",
        },
    }
