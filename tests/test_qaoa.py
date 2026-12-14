"""Weighted Max-Cut and the p=1 QAOA circuit, checked against independent maths."""
import itertools

import numpy as np
from qiskit.quantum_info import Operator, Statevector

from server import qcore as Q

TRI = [[0, 1, 1], [1, 2, 1], [0, 2, 1]]          # triangle: best cut 2
SQ = [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 0, 1]]  # 4-cycle: best cut 4 at 0101/1010


def cut(edges, bits):
    return sum(w for a, b, w in edges if bits[a] != bits[b])


def brute(edges, n):
    return max(cut(edges, b) for b in itertools.product((0, 1), repeat=n))


def test_cost_layer_is_exp_of_maxcut_hamiltonian():
    # independent construction: |psi> = e^{-i b sum X} e^{-i g C} H^n |0>, C = sum w (1 - Z_a Z_b)/2
    n, g, b = 3, 0.7, 0.4
    C = np.zeros(2 ** n)
    for i in range(2 ** n):
        C[i] = cut(TRI, [(i >> q) & 1 for q in range(n)])
    plus = np.ones(2 ** n) / np.sqrt(2 ** n)
    after_cost = np.exp(-1j * g * C) * plus
    X = np.array([[0, 1], [1, 0]])
    rx = np.cos(b) * np.eye(2) - 1j * np.sin(b) * X
    M = rx
    for _ in range(n - 1):
        M = np.kron(rx, M)
    want = M @ after_cost
    got = Statevector.from_instruction(Q.qaoa_circuit(TRI, n, g, b)).data
    assert abs(abs(np.vdot(want, got)) - 1) < 1e-9  # equal up to a global phase


def test_maxcut_check_definitions_consistent():
    n = 4
    gates = [{"t": "h", "q": [q]} for q in range(n)]
    for a, b_, w in SQ:
        gates += [{"t": "cx", "q": [a, b_]}, {"t": "rz", "q": [b_], "a": -0.6 * w}, {"t": "cx", "q": [a, b_]}]
    gates += [{"t": "rx", "q": [q], "a": 2 * 0.4} for q in range(n)]
    g = Q.validate_gates(gates, n, allow_rot=True, max_len=120)
    r = Q.maxcut_check(SQ, n, 0.6, 0.4, "full", g, list(range(n)), {"p1": 0, "p2": 0, "ro": 0}, 4000)
    assert r["best_cut"] == brute(SQ, n) == 4
    assert sorted(r["optimal_plans"]) == ["0101", "1010"]
    for k in ("top", "best_observed"):
        plan = r[f"{k}_plan" if k == "best_observed" else "top_plan"]
        val = r["best_observed_cut"] if k == "best_observed" else r["top_cut"]
        assert cut(SQ, [int(c) for c in plan]) == val      # reported value matches its partition
    assert r["best_observed_cut"] <= r["best_cut"]
    assert 0 <= r["expected_cut_ideal"] <= r["best_cut"]
    assert abs(r["expected_cut_noisy"] - r["expected_cut_ideal"]) < 0.15  # noise-free shots vs exact expectation
    assert "not quantum hardware" in r["definitions"]["simulation"]


def test_brute_force_triangle():
    assert brute(TRI, 3) == 2
