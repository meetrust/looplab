#!/usr/bin/env python3
"""Extract complete product scans and reviewable coverage from Playwright JSON reports."""

import argparse
import base64
import collections
import csv
import itertools
import json
from pathlib import Path


ROUTES = [
    "/",
    *[f"/learn/{lesson}" for lesson in ["prep", *(f"day{i}" for i in range(1, 8))]],
    "/review",
    "/lab",
    *[
        f"/lab/{lab}"
        for lab in "tensor gradient softmax attention moe loop architecture ablation".split()
    ],
    "/workbench",
    "/assessment",
    "/references",
    "/no-such-page",
]
SIZES = [1440, 1024, 760, 390, 360, 320]
EXPECTED = set(
    itertools.product(ROUTES, ["night", "day"], SIZES, ["default", "expanded"])
)


def suites(items):
    for suite in items:
        yield from suite.get("specs", [])
        yield from suites(suite.get("suites", []))


def payload(attachment):
    if body := attachment.get("body"):
        return base64.b64decode(body)
    if path := attachment.get("path"):
        return Path(path).read_bytes()
    return b""


def scopes(raw):
    yield raw
    for child in raw.get("scopes", []):
        yield from scopes(child)


def optional_write_image(attachment, output, report, project, name, attempt, index):
    if attachment["contentType"] != "image/png" or not attachment["name"].startswith(
        ("surface-", "focus-", "portal-")
    ):
        return
    slug = "".join(
        c if c.isascii() and (c.isalnum() or c in "-_") else "-"
        for c in attachment["name"]
    )
    output.mkdir(exist_ok=True)
    (
        output / f"{report}-{project}-{name[:12]}-{attempt}-{index}-{slug[:100]}.png"
    ).write_bytes(payload(attachment))


def write_csv(path, header, rows):
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(header)
        writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--require-static", nargs="*", default=[])
    parser.add_argument("report", nargs="+", type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    matrix = []
    inventory = collections.Counter()
    inventory_examples = {}
    outcomes = collections.Counter()
    static = collections.defaultdict(collections.Counter)
    test_reports = {}
    shas = set()
    with (args.out / "raw-scans.jsonl").open("w", encoding="utf-8") as raw_output:
        for path in args.report:
            report = json.loads(path.read_text(encoding="utf-8"))
            test_reports[path.stem] = {
                k: v for k, v in report["stats"].items() if k != "startTime"
            }
            for spec in suites(report["suites"]):
                is_static = spec["title"].startswith("surface-gap static ")
                for test in spec["tests"]:
                    for result in test["results"]:
                        if result["status"] == "skipped":
                            continue
                        run_info = {
                            "report": path.stem,
                            "test": spec["title"],
                            "project": test["projectName"],
                            "retry": result["retry"],
                            "testStatus": result["status"],
                        }
                        for ix, attachment in enumerate(result["attachments"]):
                            optional_write_image(
                                attachment,
                                args.out / "screenshots",
                                path.stem,
                                test["projectName"],
                                spec["id"],
                                result["retry"],
                                ix,
                            )
                            if attachment[
                                "contentType"
                            ] != "application/json" or not attachment[
                                "name"
                            ].startswith("surface-"):
                                continue
                            record = json.loads(payload(attachment))
                            if (
                                not isinstance(record, dict)
                                or "raw" not in record
                                or "stateId" not in record
                            ):
                                continue
                            raw_output.write(
                                json.dumps(
                                    {**run_info, **record},
                                    ensure_ascii=False,
                                    separators=(",", ":"),
                                )
                                + "\n"
                            )
                            route, theme, state = (
                                record[k] for k in ("route", "productTheme", "stateId")
                            )
                            width = record["viewport"]["width"]
                            browser = record["browser"]["name"]
                            shas.add(record["engineSha256"])
                            status = record["status"]
                            outcomes[
                                (browser, "static" if is_static else "state", status)
                            ] += 1
                            if is_static:
                                static[browser][(route, theme, width, state)] += 1
                            counts = collections.Counter()
                            for scope in scopes(record["raw"]):
                                counts.update(
                                    issues=len(scope["issues"]),
                                    diagnostics=len(scope["diagnostics"]),
                                    scopes=1,
                                    pairs=len(scope["pairs"]),
                                    controlPairs=len(scope["controlPairs"]),
                                    exemptions=len(scope["exemptions"]),
                                )
                                coverage = scope["coverage"] or {}
                                counts.update(
                                    candidates=coverage.get("candidates", 0),
                                    **{
                                        k: len(coverage.get(k, []))
                                        for k in (
                                            "surfaces",
                                            "excluded",
                                            "unclassified",
                                            "requiredMissing",
                                        )
                                    },
                                )
                                for disposition in ("excluded", "unclassified"):
                                    for node in coverage.get(disposition, []):
                                        meta = record.get("candidates", {}).get(
                                            node["selector"], {}
                                        )
                                        key = (
                                            disposition,
                                            node["reason"],
                                            meta.get("tag", ""),
                                            " ".join(meta.get("classes", [])),
                                            meta.get("role") or "",
                                            meta.get("ariaRole") or "",
                                            meta.get("position", ""),
                                        )
                                        inventory[key] += 1
                                        inventory_examples.setdefault(
                                            key,
                                            (
                                                route,
                                                state,
                                                width,
                                                node["label"],
                                                node["selector"],
                                            ),
                                        )
                            matrix.append(
                                (
                                    browser,
                                    record["browser"]["version"],
                                    test["projectName"],
                                    route,
                                    theme,
                                    width,
                                    record["viewport"]["height"],
                                    record["dpr"],
                                    state,
                                    record.get("proof") or "",
                                    status,
                                    record["gatePassed"],
                                    result["status"],
                                    *(
                                        counts[k]
                                        for k in (
                                            "scopes",
                                            "candidates",
                                            "surfaces",
                                            "excluded",
                                            "unclassified",
                                            "requiredMissing",
                                            "pairs",
                                            "controlPairs",
                                            "exemptions",
                                            "issues",
                                            "diagnostics",
                                        )
                                    ),
                                )
                            )
    write_csv(
        args.out / "coverage.csv",
        "browser version project route theme width height dpr state proof status gatePassed testStatus scopes candidates surfaces excluded unclassified requiredMissing pairs controlPairs exemptions issues diagnostics".split(),
        matrix,
    )
    write_csv(
        args.out / "candidate-dispositions.csv",
        "disposition reason tag classes tsRole ariaRole position occurrences route state width exampleLabel selector".split(),
        (
            (*key, count, *inventory_examples[key])
            for key, count in sorted(inventory.items())
        ),
    )
    summary = {
        "scans": len(matrix),
        "engineSha256": sorted(shas),
        "testReports": test_reports,
        "outcomes": [
            {"browser": b, "kind": k, "status": s, "count": n}
            for (b, k, s), n in sorted(outcomes.items())
        ],
        "static": {
            browser: {
                "recorded": sum(static[browser].values()),
                "unique": len(static[browser]),
                "missing": sorted(EXPECTED - static[browser].keys()),
                "unexpected": sorted(static[browser].keys() - EXPECTED),
                "duplicates": sorted(
                    key for key, count in static[browser].items() if count > 1
                ),
            }
            for browser in sorted(set(static) | set(args.require_static))
        },
    }
    (args.out / "summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        json.dumps(
            {
                "scans": len(matrix),
                "static": {
                    b: {
                        k: len(v) if isinstance(v, list) else v for k, v in data.items()
                    }
                    for b, data in summary["static"].items()
                },
            },
            ensure_ascii=False,
        )
    )
    return int(
        any(
            summary["static"][b][k]
            for b in args.require_static
            for k in ("missing", "unexpected", "duplicates")
        )
    )


if __name__ == "__main__":
    raise SystemExit(main())
