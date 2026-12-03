"""產生假的 DOMjudge event-feed (CCS 2023-06 格式) 以便在沒有 DomJudge 時測試滾榜器。

用法： python tools/gen_sample_feed.py [輸出路徑] [--teams N] [--problems N] [--seed N]
預設輸出到 data/event-feed.ndjson
"""
import argparse
import json
import random
from pathlib import Path


def fmt(sec: float) -> str:
    return f"{int(sec // 3600)}:{int(sec // 60) % 60:02d}:{sec % 60:06.3f}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out", nargs="?", default=str(Path(__file__).resolve().parent.parent / "data" / "event-feed.ndjson"))
    ap.add_argument("--teams", type=int, default=40)
    ap.add_argument("--problems", type=int, default=11)
    ap.add_argument("--seed", type=int, default=2026)
    a = ap.parse_args()
    rnd = random.Random(a.seed)

    ev = []
    tok = 0

    def emit(type_, data, id_=None):
        nonlocal tok
        tok += 1
        ev.append({"type": type_, "id": id_ if id_ is not None else (data or {}).get("id"), "data": data, "token": str(tok)})

    duration = 5 * 3600
    emit("contest", {"id": "demo", "name": "demo", "formal_name": "UTPC 2026 Demo Contest",
                     "start_time": "2026-12-01T09:00:00.000+08:00", "duration": fmt(duration),
                     "scoreboard_freeze_duration": "1:00:00.000", "penalty_time": 20}, None)
    for jt in [("AC", "correct", False, True), ("WA", "wrong answer", True, False), ("TLE", "timelimit", True, False),
               ("RTE", "run error", True, False), ("CE", "compiler error", False, False)]:
        emit("judgement-types", {"id": jt[0], "name": jt[1], "penalty": jt[2], "solved": jt[3]})
    colors = ["ff4136", "0074d9", "2ecc40", "ffdc00", "b10dc9", "ff851b", "7fdbff", "f012be", "01ff70", "aaaaaa", "39cccc", "85144b", "3d9970"]
    for i in range(a.problems):
        label = chr(65 + i)
        emit("problems", {"id": label.lower(), "label": label, "name": f"Problem {label}", "ordinal": i, "rgb": "#" + colors[i % len(colors)]})
    emit("groups", {"id": "3", "name": "大專組", "hidden": False})
    emit("groups", {"id": "4", "name": "高中組", "hidden": False})
    emit("groups", {"id": "5", "name": "Observers", "hidden": True})
    unis = ["國立臺灣大學", "國立清華大學", "國立陽明交通大學", "國立成功大學", "國立中央大學", "建國高中", "臺中一中", "高雄中學"]
    for i, u in enumerate(unis):
        emit("organizations", {"id": str(i + 1), "name": u, "formal_name": u})
    words = ["Segfault", "Dijkstra", "Overflow", "Lazy Tag", "Bitset", "Treap", "WA 到底", "AC 機器", "Fenwick", "Splay", "DP 大師", "Greedy", "隨機化", "Mo's", "FFT"]
    strength = {}
    for i in range(a.teams):
        tid = str(i + 1)
        org = rnd.randrange(len(unis))
        grp = "4" if org >= 5 else "3"
        emit("teams", {"id": tid, "name": f"{rnd.choice(words)} {i + 1}", "display_name": None,
                       "organization_id": str(org + 1), "group_ids": [grp]})
        strength[tid] = rnd.random()
    emit("teams", {"id": "999", "name": "Observer Team", "organization_id": "1", "group_ids": ["5"]})

    diff = [rnd.random() for _ in range(a.problems)]
    sid = 0
    subs = []
    for tid, s in strength.items():
        for pi in range(a.problems):
            if rnd.random() > s * 1.5 - diff[pi] * 0.8 + 0.2:
                if rnd.random() < 0.3:  # 嘗試但沒解出
                    for _ in range(rnd.randint(1, 3)):
                        subs.append((rnd.uniform(600, duration - 30), tid, pi, rnd.choice(["WA", "TLE", "RTE", "CE"])))
                continue
            t = rnd.uniform(300, duration - 60) * (0.4 + diff[pi])
            t = min(t, duration - 30)
            for _ in range(rnd.choice([0, 0, 0, 1, 1, 2, 3])):
                subs.append((max(60, t - rnd.uniform(60, 1500)), tid, pi, rnd.choice(["WA", "WA", "TLE", "RTE", "CE"])))
            subs.append((t, tid, pi, "AC"))
    subs.sort()
    jid = 0
    for t, tid, pi, verdict in subs:
        sid += 1
        jid += 1
        emit("submissions", {"id": str(sid), "team_id": tid, "problem_id": chr(65 + pi).lower(), "language_id": "cpp",
                             "contest_time": fmt(t), "time": "2026-12-01T09:00:00.000+08:00"})
        emit("judgements", {"id": str(jid), "submission_id": str(sid), "judgement_type_id": None, "start_contest_time": fmt(t + 1)})
        emit("judgements", {"id": str(jid), "submission_id": str(sid), "judgement_type_id": verdict,
                            "start_contest_time": fmt(t + 1), "end_contest_time": fmt(t + 5), "valid": True})
    emit("state", {"started": "x", "ended": "y", "frozen": "z", "thawed": None, "finalized": None, "end_of_updates": None}, None)

    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(json.dumps(e, ensure_ascii=False) for e in ev) + "\n", encoding="utf-8")
    print(f"寫入 {len(ev)} 筆事件、{len(subs)} 筆提交至 {out}")


if __name__ == "__main__":
    main()
