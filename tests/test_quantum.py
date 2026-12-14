"""Quantum correctness against textbook results (Qiskit Statevector / Aer)."""
import math

import numpy as np
from qiskit import qasm2
from qiskit.quantum_info import DensityMatrix, Statevector, partial_trace

from server import qcore as Q
from server.agent import _edits, _fid

BELL = [{"t": "h", "q": [0]}, {"t": "cx", "q": [0, 1]}]


def test_bell_state_exact():
    sv = Statevector.from_instruction(Q.to_qc(BELL, 2))
    want = np.array([1, 0, 0, 1]) / math.sqrt(2)  # (|00> + |11>)/sqrt2
    assert abs(abs(np.vdot(want, sv.data)) ** 2 - 1) < 1e-12
    assert Q.cost(BELL) == {"cx": 1, "depth": 2, "sw": 0}


def test_bell_is_entangled_by_state_not_by_histogram():
    rho = DensityMatrix(Statevector.from_instruction(Q.to_qc(BELL, 2)))
    red = partial_trace(rho, [1])
    purity = float(np.real(np.trace(red.data @ red.data)))
    assert abs(purity - 0.5) < 1e-12  # maximally mixed reduced state: pure global state is entangled
    # a classical 50/50 mixture gives the SAME histogram but is not entangled (reduced states stay... and global is mixed)
    mix = DensityMatrix(np.diag([.5, 0, 0, .5]))
    assert abs(float(np.real(np.trace(mix.data @ mix.data))) - 0.5) < 1e-12  # global purity 0.5: not a pure entangled state
    assert np.allclose(mix.probabilities(), rho.probabilities())


def test_ghz_3_and_5_all_shapes():
    for n in (3, 5):
        sh = Q.shapes(n, "GHZ")
        for name, g in sh.items():
            r = Q.state_check(g, n)
            assert r["correct"] and r["state_fidelity"] > 0.999999, (n, name)
            assert set(r["outcomes"]) == {"0" * n, "1" * n}
            assert all(abs(v - .5) < 1e-6 for v in r["outcomes"].values())
        assert Q.cost(sh["star"])["cx"] == n - 1 and Q.cost(sh["chain"])["cx"] == n - 1
        assert Q.cost(sh["chain"])["depth"] == n          # H then a sequential chain
        assert Q.cost(sh["tree"])["depth"] == 1 + math.ceil(math.log2(n))  # fan-out doubles each layer


def test_wrong_phase_ghz_rejected_although_histogram_matches():
    bad = [{"t": "x", "q": [0]}, {"t": "h", "q": [0]}, {"t": "cx", "q": [0, 1]}, {"t": "cx", "q": [1, 2]}]  # (|000>-|111>)/sqrt2
    r = Q.state_check(bad, 3)
    assert r["state_fidelity"] < 1e-9 and not r["correct"]
    c = Q.run(bad, 3, [0, 1, 2], {"p1": 0, "p2": 0, "ro": 0}, 2000, 1)
    assert _fid(c, 3) > 0.99  # Hellinger (histogram) can't tell: that's why patches are scored by state fidelity


def test_debug_search_scores_by_state_fidelity():
    bug = [{"t": "h", "q": [0]}, {"t": "cx", "q": [1, 0]}, {"t": "cx", "q": [1, 2]}]
    ed = _edits(bug, 3)
    assert ed[0]["fid"] > 0.999 and Q.state_check(ed[0]["g"], 3)["correct"]


def test_aer_ideal_and_noisy():
    g = Q.shapes(3, "GHZ")["chain"]
    ideal = Q.run(g, 3, [0, 1, 2], {"p1": 0, "p2": 0, "ro": 0}, 4000, 7)
    assert set(ideal) <= {0, 7} and abs(ideal.get(0, 0) / 4000 - .5) < .05
    noisy = Q.run(g, 3, [0, 1, 2], {"p1": .01, "p2": .05, "ro": .03}, 4000, 7)
    p = Q.ghz_stats(noisy, 3)["p"]
    assert p < 0.97 and p > 0.6  # noise lowers success probability, but not to random


def test_routing_on_line_counts_cnots_only():
    star = Q.shapes(4, "GHZ")["star"]
    r = Q.route(star, 4, "line", [0, 1, 2, 3], "basic")
    assert r["sw"] >= 1 and r["cx"] == 3 + 3 * r["sw"]  # each SWAP is 3 CNOTs; counts are CNOTs, never ECR
    full = Q.route(star, 4, "full", [0, 1, 2, 3], "basic")
    assert full["sw"] == 0 and full["cx"] == 3


def test_qasm_export_matches_executed_circuit():
    g = Q.shapes(3, "GHZ")["chain"]
    txt = Q.qasm(g, 3, [0, 1, 2], [0, 1, 2], "test")
    qc = qasm2.loads(txt)
    ops = qc.count_ops()
    assert ops.get("cx") == 2 and ops.get("h") == 1 and ops.get("measure") == 3
