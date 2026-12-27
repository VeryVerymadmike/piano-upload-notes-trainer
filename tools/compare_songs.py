"""Compares a song made by ./add-song with a song checked by hand, to see how well a lesson was extracted.

    python3 tools/compare_songs.py songs/made.js songs/checked.js

Prints: notes found (same key, starting within 60 ms), how many of those have the same hand and
the same finger, and whether the training parts start where the reference's do.
Use --shift MS when the two songs start at different times.
"""

import argparse
import json
import re


def load(path):
    text = open(path, encoding="utf-8").read()
    notes = [json.loads(m) for m in re.findall(r'\{\s*"midi"[^{}]*\}', text)]
    phrases = []
    block = re.search(r"phrases:\s*\[(.*?)\]", text, flags=re.S)
    if block:
        phrases = [json.loads(m) for m in re.findall(r"\{[^{}]*\}", block[1])]
    return notes, phrases


def main():
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("made")
    p.add_argument("reference")
    p.add_argument("--shift", type=int, default=0, help="ms to add to the made song's times")
    p.add_argument("--tolerance", type=int, default=60, help="ms a note may be off (default 60)")
    a = p.parse_args()

    made, made_parts = load(a.made)
    ref, ref_parts = load(a.reference)
    for n in made:
        n["startMs"] += a.shift
    used, pairs = set(), []
    for r in ref:
        hit = [i for i, m in enumerate(made) if i not in used and m["midi"] == r["midi"] and abs(m["startMs"] - r["startMs"]) <= a.tolerance]
        if hit:
            used.add(hit[0])
            pairs.append((r, made[hit[0]]))
    precision = len(pairs) / max(1, len(made))
    recall = len(pairs) / max(1, len(ref))
    f1 = 2 * precision * recall / (precision + recall) if pairs else 0
    print(f"notes:   {len(made)} made, {len(ref)} in the reference, {len(pairs)} the same (F1 {f1:.0%})")
    for key, name in (("hand", "hands"), ("f", "fingers")):
        both = [(r, m) for r, m in pairs if r.get(key) and m.get(key)]
        if both:
            same = sum(r[key] == m[key] for r, m in both)
            print(f"{name + ':':8s} {same} of {len(both)} the same ({same / len(both):.0%})")
    if ref_parts:
        starts = [q["startMs"] + a.shift for q in made_parts]
        ok = sum(any(abs(s - r["startMs"]) <= 120 for s in starts) for r in ref_parts)
        print(f"parts:   {len(made_parts)} made, {len(ref_parts)} in the reference, {ok} start where the reference's do")


if __name__ == "__main__":
    main()
