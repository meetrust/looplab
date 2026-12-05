"""One reproducible public-validation fixture of all six frozen V2 shards and aggregate statistics."""

import argparse
import json
import subprocess
from pathlib import Path

from release_finalize import PENDING, REPO, ROOT, collect
from release_statistics import read, require, sha, summarize_traces


def main(directory):
    directory.mkdir(parents=True, exist_ok=False)
    commit = subprocess.check_output(["git", "-C", str(REPO), "rev-parse", "HEAD"], text=True).strip()
    receipt = collect(ROOT / "study", PENDING, None, directory / "synthetic-results", "fixture", commit, fixture=True)
    stats = read(directory / "synthetic-results/analysis.json")
    index = read(directory / "synthetic-results/v2-shard-index.json")
    require(receipt["gateSha256"] == "fixture" and receipt["technicalFixture"], "fixture provenance")
    require(
        stats["primary"]["n"] == 5
        and len(stats["predeclaredPairs"]) == 69
        and sum(p["candidateBeforeRelease"] for p in stats["predeclaredPairs"]) == 68,
        "paired missingness",
    )
    part = next(x for x in index["shards"] if x["file"].startswith("parens-data"))
    raw = read(directory / "synthetic-results/v2" / part["file"])
    row = next(r for r in raw["runs"] if r["id"] == "parens-data-A_dense-s2")
    require(
        part["comparison"]["status"] == "partial"
        and row["status"] == "failed"
        and row["final"] is None
        and len(row["curve"]) == 150
        and len(row["budget"]["steps"]) == 150,
        "missing 300-step endpoint",
    )
    results = {
        "passed": True,
        "formalTestRead": False,
        "sourceCommit": commit,
        "completedValidationFixtureRecords": 89,
        "unavailableEndpointRecords": 1,
        "shardsValidatedByPythonAndTypescript": len(index["shards"]),
        "sharedReferences": index["reusedReferenceIds"],
        "resultReceiptSha256": sha(directory / "synthetic-results/result-receipt.json"),
    }
    case = {"protocol": "prompt-only-greedy-v2", "maxNewTokens": 8, "traces": [], "groups": []}
    try:
        summarize_traces("vartrack", case, {(5, "hops-5", False): 128})
    except ValueError as exc:
        require("denominators" in str(exc), "denominator denial")
        results["wrongDenominatorDenied"] = True
    else:
        raise ValueError("wrong denominator accepted")
    print(json.dumps(results, sort_keys=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fresh_output", type=Path)
    main(parser.parse_args().fresh_output)
