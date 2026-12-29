"""Optional lightweight worker bridging Rota38 to local TITAN MaxPB / MUS solver in Desktop/pnp.

Reads one JSON object on stdin, writes one JSON object on stdout.
Never mutates any external state and stays strictly bounded in time/conflicts.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any


def _ensure_pnp_import(pnp_root: str) -> bool:
    p = Path(pnp_root)
    if not p.exists():
        return False
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))
    return True


def handle_mus(payload: dict[str, Any]) -> dict[str, Any]:
    """Extract exact Minimal Unsatisfiable Subset from probe truth table."""
    from pnp_lab.maxpb_optimizer import extract_mus
    from pnp_lab.pb_cdcl_solver import PBConstraint

    labels: list[str] = [str(x) for x in payload.get("labels", [])]
    failed_subsets: list[list[int]] = payload.get("failed_subsets", [])
    n = len(labels)
    if n == 0:
        return {"ok": True, "engine": "titan_mus", "mus_labels": []}

    # Variable i (1..n) = 1 means constraint i is enforced.
    # Each failed subset S means: NOT all i in S can simultaneously be 1 -> sum_{i in S} (-x_i) >= 1 - |S|
    fixed_hard: list[PBConstraint] = []
    for subset in failed_subsets:
        uniq = sorted({int(i) for i in subset if 0 <= int(i) < n})
        if not uniq:
            continue
        terms = {i + 1: -1 for i in uniq}
        fixed_hard.append(PBConstraint(terms=terms, rhs=1 - len(uniq)))

    labeled = [(PBConstraint(terms={i + 1: 1}, rhs=1), labels[i]) for i in range(n)]
    res = extract_mus(n_vars=n, labeled_constraints=labeled, fixed_hard=fixed_hard, max_conflicts=2000)
    return {
        "ok": True,
        "engine": "titan_mus",
        "is_unsat": bool(res.get("is_unsat", False)),
        "mus_labels": list(res.get("mus_labels", [])),
        "veripb_verified": bool(res.get("veripb_verified", False)),
        "time_ms": float(res.get("time_ms", 0.0)),
    }


def handle_maxpb_order(payload: dict[str, Any]) -> dict[str, Any]:
    """Solve visit ordering (N <= 6 stops) via Weighted MaxPB exact optimizer."""
    from pnp_lab.maxpb_optimizer import MaxPBProblem, solve_maxpb
    from pnp_lab.pb_cdcl_solver import PBConstraint

    n = int(payload["n"])
    matrix: list[list[int]] = payload["matrix"]
    return_to_start = bool(payload.get("return_to_start", False))
    pos_penalty: list[list[int]] = payload.get("pos_penalty", [[0] * n for _ in range(n)])

    if n <= 1:
        return {"ok": True, "engine": "titan_maxpb", "order": list(range(n)), "cost": 0}

    def xvar(i: int, p: int) -> int:
        return 1 + i * n + p

    pair_map: dict[tuple[int, int, int], int] = {}
    next_var = 1 + n * n
    for p in range(n - 1):
        for i in range(n):
            for j in range(n):
                if i == j:
                    continue
                pair_map[(i, j, p)] = next_var
                next_var += 1

    hard: list[PBConstraint] = []
    # Each stop visited at exactly 1 position
    for i in range(n):
        hard.append(PBConstraint(terms={xvar(i, p): 1 for p in range(n)}, rhs=1))
        hard.append(PBConstraint(terms={xvar(i, p): -1 for p in range(n)}, rhs=-1))
    # Each position has exactly 1 stop
    for p in range(n):
        hard.append(PBConstraint(terms={xvar(i, p): 1 for i in range(n)}, rhs=1))
        hard.append(PBConstraint(terms={xvar(i, p): -1 for i in range(n)}, rhs=-1))
    # Link y(i, j, p) >= x(i, p) + x(j, p+1) - 1
    for (i, j, p), yv in pair_map.items():
        hard.append(PBConstraint(terms={yv: 1, xvar(i, p): -1, xvar(j, p + 1): -1}, rhs=-1))

    soft: list[tuple[PBConstraint, int, str]] = []
    for i in range(n):
        w = max(0, int(matrix[0][i + 1]))
        if w > 0:
            soft.append((PBConstraint(terms={xvar(i, 0): -1}, rhs=0), w, f"start->{i}"))
        if return_to_start:
            wr = max(0, int(matrix[i + 1][0]))
            if wr > 0:
                soft.append((PBConstraint(terms={xvar(i, n - 1): -1}, rhs=0), wr, f"{i}->start"))

    for i in range(n):
        for p in range(n):
            wp = max(0, int(pos_penalty[i][p]))
            if wp > 0:
                soft.append((PBConstraint(terms={xvar(i, p): -1}, rhs=0), wp, f"pos({i},{p})"))

    for (i, j, p), yv in pair_map.items():
        w = max(0, int(matrix[i + 1][j + 1]))
        if w > 0:
            soft.append((PBConstraint(terms={yv: -1}, rhs=0), w, f"edge({i}->{j}@{p})"))

    prob = MaxPBProblem(n_vars=next_var - 1, hard=hard, soft=soft)
    res = solve_maxpb(prob, max_conflicts=8000, certify_opt=False, use_native_pb=True)
    assign = res.get("assignment")
    if not assign:
        return {"ok": False, "engine": "titan_maxpb", "error": "No assignment"}

    order = [-1] * n
    for i in range(n):
        for p in range(n):
            vid = xvar(i, p) - 1
            if vid < len(assign) and int(assign[vid]) == 1:
                order[p] = i
    if -1 in order or len(set(order)) != n:
        return {"ok": False, "engine": "titan_maxpb", "error": "Invalid permutation"}

    return {
        "ok": True,
        "engine": "titan_maxpb",
        "order": order,
        "cost": int(res.get("opt_cost", 0)),
        "time_ms": float(res.get("time_ms", 0.0)),
    }


def main() -> int:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw)
        pnp_root = str(payload.get("pnp_root", r"C:\Users\Taha\Desktop\pnp"))
        if not _ensure_pnp_import(pnp_root):
            print(json.dumps({"ok": False, "error": "pnp_root not found"}))
            return 0
        mode = payload.get("mode")
        if mode == "mus":
            out = handle_mus(payload)
        elif mode == "maxpb-order":
            out = handle_maxpb_order(payload)
        else:
            out = {"ok": False, "error": f"Unknown mode: {mode}"}
        print(json.dumps(out))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
