"""Open items by owner (S9-D1, DX-278; handoff H:1280-1282 four categories, H:1468 open issues).

Run:   python3 -I tools/gen_open_items.py [--write] [--check]
Inputs (read, next to this tools/ dir):
  INTEGRATION_GAPS.md   the summary table (rows `| BR-nn | title | needed by | affected actions | safe behaviour |`,
                        status = the bold text that opens the last cell), the YAML blocks (`category`, `upstream_owner`,
                        `requested_upstream_change`) and the append-only amendment lines `- amend BR-nn · **status** · …`;
  s9_staged/INTEGRATION_GAPS_S9_ROWS.md  proposed rows not yet confirmed by the lead (same table format; a gap id
                        present in INTEGRATION_GAPS.md wins);
  F*_TODO.md            follow-up tables `| F<n>-<k> | item | source | status |` (owner T unless the status names Q / P),
                        and their append-only `- amend F<n>-<k> · **status** · …` lines (an amended status wins);
  phase-reports/ANX-09.md  the exit-gate ledger rows `| ANX-0n | … |`: the gates a BR blocks are the ledger rows naming it.
Columns `Implementation owner` and `Permission needed` (addendum A: §7.1, S11-D3) are derived from the owner group and the
status words only (`owner_cols`): PROPOSAL → the producer owner edits a protected file; Q-ACCESS → a grant, then T runs it;
P → Bobby's provider adapter; DECISION → Bobby decides; T → thanhvuong, no permission.
Output: the open-items section, printed; `--write` puts it between `<!-- open-items:begin -->` and
`<!-- open-items:end -->` (and the counts-only table between `<!-- open-items-summary:begin / end -->`) in
phase-reports/ANX-09.md and hifi_appendix/06_HANDOFF_s11.md, wherever those markers exist;
`--check` exits 1 when a marked block differs, when an open row cannot be classified, or when a row is unparsable.

Grouping (H:1280): Bobby · provider (P) ← P_CONTRACT_DEPENDENCY; Bobby · QuantBT / platform / deploy (Q) ←
Q_UPSTREAM_REQUEST, B_DEPLOY, "Q wires / runs / builds", "T + Q"; DECISION ← DECISION (Bobby or joint);
thanhvuong (T) ← T_IN_SCOPE, B_CONTRACT (AI Native backend contract, owner T after the V1.1 remap, lead decision S9 D1 Q2;
the block still says `upstream_owner: codex`, flagged per row); follow-ups marked `OPEN · B` count as Q (same decision). Rows without a bold status use documented defaults only:
BR-10 = P (INTEGRATION_GAPS.md:3, "stays with Bobby's own schedule"), BR-11…BR-17 = Q_UPSTREAM_REQUEST with a T
fallback (INTEGRATION_GAPS.md:161). Closed = CLOSED*, ANSWERED, SELF_DECIDED, RESOLVED. Nothing is counted by hand;
the same inputs give the same bytes. Pure stdlib.
"""
import re
import sys
from collections import Counter, OrderedDict
from pathlib import Path

HERE = Path(__file__).resolve().parent
IMPL = HERE.parent
GAPS = IMPL / "INTEGRATION_GAPS.md"
STAGED = IMPL / "s9_staged/INTEGRATION_GAPS_S9_ROWS.md"
REPORT = IMPL / "phase-reports/ANX-09.md"
HO_STAGE = IMPL / "hifi_appendix/06_HANDOFF_s11.md"
BEGIN, END = "<!-- open-items:begin -->", "<!-- open-items:end -->"
SBEGIN, SEND = "<!-- open-items-summary:begin -->", "<!-- open-items-summary:end -->"
CHECK = "--check" in sys.argv
WRITE = "--write" in sys.argv
GROUPS = OrderedDict([
    ("P", "Bobby · provider (P)"),
    ("Q", "Bobby · QuantBT / platform / deploy (Q, B_DEPLOY)"),
    ("DECISION", "DECISION (Bobby or joint)"),
    ("T", "thanhvuong (T)"),
])
DOCUMENTED = {"BR-10": ("OPEN · P_CONTRACT_DEPENDENCY", "INTEGRATION_GAPS.md:3")}
DOCUMENTED.update({f"BR-{n}": ("OPEN · Q_UPSTREAM_REQUEST (T fallback)", "INTEGRATION_GAPS.md:161") for n in range(11, 18)})
CLOSED = re.compile(r"^(CLOSED|ANSWERED|SELF_DECIDED|RESOLVED)", re.I)
PROBLEMS = []
UNTRACKED = []  # follow-up rows in a table without a status column (F2_TODO.md)


def cells(line):
    out, cur, esc = [], "", False
    body = line.strip()[1:-1] if line.strip().endswith("|") else line.strip()[1:]
    for ch in body:
        if ch == "\\" and not esc:
            esc = True
            cur += ch
            continue
        if ch == "|" and not esc:
            out.append(cur.strip())
            cur = ""
        else:
            cur += ch
        esc = False
    out.append(cur.strip())
    return out


def short(text, n=160):
    text = re.sub(r"\s+", " ", text).strip()
    return text if len(text) <= n else text[: n - 1].rstrip() + "…"


def md(text):
    return re.sub(r"(?<!\\)\|", r"\\|", text)  # S11-D3: an already escaped pipe stays one escaped pipe


def parse_blocks(text):
    blocks = {}
    for chunk in re.split(r"\n- gap_id: ", text)[1:]:
        gid = chunk.split("\n", 1)[0].strip()
        fields = dict(re.findall(r"^  ([a-z_]+): ?(.*)$", chunk, re.M))
        blocks.setdefault(gid, fields)
    return blocks


def parse_gap_rows(text, origin):
    rows = OrderedDict()
    for n, line in enumerate(text.splitlines(), 1):
        if not re.match(r"^\| BR-\d{2,3} \|", line):
            continue
        c = cells(line)
        if len(c) < 5:
            PROBLEMS.append(f"{origin}:{n} unparsable gap row")
            continue
        gid, title, needed, affected, safe = c[0], c[1], c[2], c[3], " | ".join(c[4:])
        m = re.match(r"\*\*(.+?)\*\*:?\s*(.*)$", safe)
        status, rest = (m.group(1).rstrip(":"), m.group(2)) if m else (None, safe)
        rows.setdefault(gid, dict(gid=gid, title=title, needed=needed, affected=affected, status=status,
                                  safe=rest, where=f"{origin}:{n}"))
    return rows


def parse_amendments(text, name="INTEGRATION_GAPS.md", ident=r"BR-\d{2,3}"):
    """Append-only status lines `- amend <id> · **<status>** · <evidence>`; the last line for an id wins."""
    out = {}
    for n, line in enumerate(text.splitlines(), 1):
        m = re.match(rf"^- amend ({ident}) · \*\*(.+?)\*\* · (.*)$", line)
        if m:
            out[m.group(1)] = (m.group(2), f"{name}:{n}")
    return out


def group_of(status):
    s = status.upper()
    if "P_CONTRACT" in s:
        return "P"
    if "DECISION" in s:
        return "DECISION"
    if "Q_UPSTREAM" in s or "B_DEPLOY" in s or re.search(r"\bQ (WIRES|RUNS|BUILDS)\b", s) or "T + Q" in s:
        return "Q"
    if "T_IN_SCOPE" in s or "B_CONTRACT" in s:
        return "T"
    return None


def owner_cols(group, status):
    """(implementation owner, permission needed) for an open row, from its group and status words only (A: §7.1)."""
    s = status.upper()
    if group == "P":
        return "Bobby (provider adapter); consumer done (T)", "provider-native change by Bobby"
    if group == "DECISION":
        return "Bobby", "Bobby decides"
    if group == "Q":
        if "Q-ACCESS" in s or "B_DEPLOY" in s:
            return "T runs it once granted", "Bobby grants access / service / value"
        if "PROPOSAL" in s:
            return "producer owner (Bobby); consumer done (T)", "approval to edit a protected producer"
        return "Bobby", "Bobby"
    return "thanhvuong", "none"


def ledger_gates():
    gates = {}
    text = REPORT.read_text(encoding="utf-8") if REPORT.is_file() else ""
    for line in text.splitlines():
        if re.match(r"^\| ANX-0\d \|", line):
            phase = cells(line)[0]
            for br in re.findall(r"BR-\d{2,3}", line):
                gates.setdefault(br, [])
                if phase not in gates[br]:
                    gates[br].append(phase)
    return gates


def parse_f_items():
    items = []
    for f in sorted(IMPL.glob("F*_TODO.md"), key=lambda p: int(re.search(r"F(\d+)", p.name).group(1))):
        text = f.read_text(encoding="utf-8")
        head = text.splitlines()[0] if text else ""
        phases = re.findall(r"ANX-0\d", head)
        amend = parse_amendments(text, f.name, r"F\d+-\d+")
        for n, line in enumerate(text.splitlines(), 1):
            if not re.match(r"^\| F\d+-\d+ \|", line):
                continue
            c = cells(line)
            if len(c) == 3 and "| Status" in text:
                fid, item, status, source = c[0], c[1], c[2], ""
            elif len(c) == 3:
                UNTRACKED.append(f"{f.name}:{n}")
                continue
            elif len(c) >= 4:
                fid, item, source, status = c[0], c[1], c[2], c[3]
            else:
                PROBLEMS.append(f"{f.name}:{n} unparsable follow-up row")
                continue
            status = status.replace("**", "")
            if fid in amend:
                status = f"{amend[fid][0]} (amended `{amend[fid][1]}`)"
            st = status.upper()
            if st.startswith(("DONE", "CLOSED", "WONTFIX", "SUPERSEDED", "MOVED")) and not re.search(r"\bOPEN\b", st):
                continue
            if "DECISION" in st:
                g = "DECISION"
            elif re.search(r"· Q\b|\bQ GRANT\b|\bQ (WIRES|RUNS|BUILDS)\b|T \+ Q|· B\b", st):
                g = "Q"
            elif re.search(r"· P\b", st):
                g = "P"
            else:
                g = "T"
            items.append(dict(fid=fid, item=item, source=source, status=status, gate="/".join(phases) or "?",
                              blocked_by=", ".join(sorted(set(re.findall(r"BR-\d{2,3}", status + " " + source)))),
                              group=g, where=f"{f.name}:{n}"))
    return items


def build():
    text = GAPS.read_text(encoding="utf-8")
    rows = parse_gap_rows(text, "INTEGRATION_GAPS.md")
    staged = {}
    if STAGED.is_file():
        st_text = STAGED.read_text(encoding="utf-8")
        staged = parse_gap_rows(st_text, "s9_staged/INTEGRATION_GAPS_S9_ROWS.md")
        for gid, r in staged.items():
            if gid not in rows:
                r["staged"] = True
                rows[gid] = r
        blocks = parse_blocks(text + "\n" + st_text)
    else:
        blocks = parse_blocks(text)
    amend = parse_amendments(text)
    gates = ledger_gates()
    open_rows, closed = OrderedDict((g, []) for g in GROUPS), []
    for gid, r in rows.items():
        status, src = r["status"], None
        if status is None and gid in DOCUMENTED:
            status, src = DOCUMENTED[gid]
        if status is None and blocks.get(gid, {}).get("category"):
            status = f"{blocks[gid].get('status', 'OPEN')} · {blocks[gid]['category']}"
        if gid in amend:
            status, src = amend[gid]
        if status is None:
            PROBLEMS.append(f"{gid}: no status ({r['where']})")
            continue
        r["status"], r["status_src"] = status, src
        if CLOSED.match(status):
            closed.append(r)
            continue
        g = group_of(status)
        if g is None:
            PROBLEMS.append(f"{gid}: status {status!r} has no owner group ({r['where']})")
            continue
        blk = blocks.get(gid, {})
        flip = re.sub(r"^\[ĐỀ XUẤT\]\s*", "", blk.get("requested_upstream_change", "").strip().strip('"')).strip()
        r["flip"] = r["title"] if not flip or flip == "see the table row" else flip
        r["codex"] = "B_CONTRACT" in status.upper() and "codex" in blk.get("upstream_owner", "")
        r["gates"] = ", ".join(gates.get(gid, [])) or r["needed"]
        open_rows[g].append(r)
    return open_rows, closed, parse_f_items(), staged


def render(open_rows, closed, items, staged):
    out = [BEGIN, "",
           "Generated by `implementation/tools/gen_open_items.py` from `INTEGRATION_GAPS.md` (table, blocks, amendment lines S9, S10, S11), "
           "`s9_staged/INTEGRATION_GAPS_S9_ROWS.md` when present (proposed rows, marked `staged`), `F*_TODO.md` (tables and amendment lines S9, S10, S11) and the ledger of this report. "
           "`Implementation owner` / `Permission needed` are derived from the owner group and the status words (A: §7.1). "
           "Do not edit between the markers.", "",
           "| Owner group | Open gaps | Open follow-ups | Of which staged (proposed) |", "|---|---|---|---|"]
    fcount = Counter(i["group"] for i in items)
    for g, label in GROUPS.items():
        out.append(f"| {label} | {len(open_rows[g])} | {fcount.get(g, 0)} | {sum(1 for r in open_rows[g] if r.get('staged'))} |")
    out.append(f"| **Total** | **{sum(len(v) for v in open_rows.values())}** | **{len(items)}** | **{sum(1 for v in open_rows.values() for r in v if r.get('staged'))}** |")
    untracked = sorted({u.split(":")[0] for u in UNTRACKED})
    out += ["", f"Closed or answered gaps (not listed): {len(closed)}. Follow-up rows without a status column, not counted: "
            f"{len(UNTRACKED)} ({', '.join(untracked) or 'none'}). Follow-ups per file: "
            + ", ".join(f"{k} {v}" for k, v in sorted(Counter(i['where'].split('_')[0] for i in items).items(), key=lambda x: int(x[0][1:]))) + "."]
    for g, label in GROUPS.items():
        out += ["", f"#### {label}", ""]
        if open_rows[g]:
            out += ["| Gap | Title | Status | Implementation owner | Permission needed | Gate blocked | Safe behaviour | Minimum to flip |", "|---|---|---|---|---|---|---|---|"]
            for r in open_rows[g]:
                tag = " · staged" if r.get("staged") else ""
                tag += " · block owner `codex`, grouped T by lead decision S9 D1 Q2" if r.get("codex") else ""
                st = r["status"] + (f" (`{r['status_src']}`)" if r.get("status_src") else "")
                own, perm = owner_cols(g, r["status"])
                out.append(f"| {r['gid']}{tag} | {md(short(r['title'], 110))} | {md(st)} | {own} | {perm} | {md(short(r['gates'], 60))} | "
                           f"{md(short(r['safe'], 140))} | {md(short(r['flip'], 140))} |")
        else:
            out.append("No open gap.")
        fi = [i for i in items if i["group"] == g]
        if fi:
            out += ["", "| Follow-up | Item | Gate | Status | Implementation owner | Permission needed | Blocked by | Source |", "|---|---|---|---|---|---|---|---|"]
            for i in fi:
                own, perm = owner_cols(g, i["status"])
                out.append(f"| {i['fid']} | {md(short(i['item'], 140))} | {i['gate']} | {md(short(i['status'], 60))} | {own} | {perm} | {i['blocked_by'] or 'none'} | {md(short(i['source'], 60))} |")
    out += ["", END]
    return "\n".join(out)


def render_summary(open_rows, items):
    fcount = Counter(i["group"] for i in items)
    out = [SBEGIN, "", "| Owner group | Open gaps | Open follow-ups |", "|---|---|---|"]
    for g, label in GROUPS.items():
        out.append(f"| {label} | {len(open_rows[g])} | {fcount.get(g, 0)} |")
    out += [f"| **Total** | **{sum(len(v) for v in open_rows.values())}** | **{len(items)}** |", "",
            "Generated by `implementation/tools/gen_open_items.py`; rows per owner in `implementation/phase-reports/ANX-09.md` §7.", "", SEND]
    return "\n".join(out)


def replace_block(text, block, begin=BEGIN, end=END):
    if begin not in text or end not in text:
        return text
    b = text.index(begin)
    e = text.index(end, b) + len(end)
    return text[:b] + block + text[e:]


def main():
    open_rows, closed, items, staged = build()
    block = render(open_rows, closed, items, staged)
    summary = render_summary(open_rows, items)
    if any(l != l.rstrip() for l in (block + "\n" + summary).split("\n")):
        PROBLEMS.append("trailing whitespace in the rendered block")
    targets = [p for p in (REPORT, HO_STAGE) if p.is_file()]
    stale = []
    for p in targets:
        text = p.read_text(encoding="utf-8")
        new = replace_block(replace_block(text, block), summary, SBEGIN, SEND)
        if new != text:
            if WRITE and not CHECK:
                p.write_text(new, encoding="utf-8")
            else:
                stale.append(p.name)
    if PROBLEMS:
        for x in PROBLEMS:
            print("FAIL", x)
        sys.exit(1)
    if CHECK:
        if stale:
            print("STALE", ", ".join(stale))
            sys.exit(1)
        total = sum(len(v) for v in open_rows.values())
        print(f"Check OK · open gaps {total} · follow-ups {len(items)} · closed {len(closed)} · "
              + " · ".join(f"{g} {len(open_rows[g])}+{sum(1 for i in items if i['group'] == g)}" for g in GROUPS))
        sys.exit(0)
    if not WRITE:
        print(block)


if __name__ == "__main__":
    main()
