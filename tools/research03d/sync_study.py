"""Install or verify the public presentation inputs from the frozen 03-C archive."""

import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

REPO = Path(__file__).resolve().parents[2]
PUBLIC = Path("apps/web/public/research/phase-03c")
INDEX = Path("apps/web/src/content/data/phase-03c-index.json")
ARCHIVE_SHA = "0a6df4b7912b5c082484d25bb53c6231585755f66af2ab264182818de569b29b"
READ_ONLY_SHA = "5892b2f1b5f7fa6ed452177fb63c0f1f5d69470ca4162937e8431506d89931b1"
MANIFEST_SHA = "9593a200f5953a04c571a9b2296e7b82b8ba8ac54318ede1115b776e563c87b5"
LEDGER_SHA = "e116f23afc61a4e3c41691ee28a19e344acdeec0af427c99f1acdf51934bfefa"
SOURCE = "79a999a8dc26210b22b4324fe888fa3c20726f0a"
TREE = "e94dd1bbc0d799f11de6d347157472285e1b60ae"
SHARDS = {
    "vartrack-flops-main-1": "Vartrack · FLOPs 匹配",
    "vartrack-params-main-1": "Vartrack · 参数匹配",
    "vartrack-data-main-1": "Vartrack · 数据匹配",
    "vartrack-data-controls-1": "Vartrack · 机制对照",
    "add-data-main-1": "Add · 数据匹配",
    "parens-data-main-1": "Parens · 数据匹配",
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encode(data):
    return (
        json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    ).encode()


def inputs(path):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != ARCHIVE_SHA:
            raise ValueError("03-C 最终 ZIP 的 SHA-256 不符")
    with ZipFile(path) as archive:
        hashes = {
            line.split()[1]: line.split()[0]
            for line in archive.read("SHA256SUMS").decode().splitlines()
        }

        def read(name):
            content = archive.read(name)
            if sha(content) != hashes[name]:
                raise ValueError(f"{name} 与原 SHA256SUMS 不符")
            return content

        manifest = "experiment/training-manifest.json"
        ledger = "resources/final-ledger.json"
        if sha(read(manifest)) != MANIFEST_SHA or sha(read(ledger)) != LEDGER_SHA:
            raise ValueError("03-C 正式 manifest 或资源账本身份不符")
        shard_index = json.loads(read("results/v2-shard-index.json"))
        receipt = json.loads(read("results/result-receipt.json"))
        resources = json.loads(read("resources/resource-summary.json"))
        pending = json.loads(read("experiment/test-release-pending.json"))
        aggregates = json.loads(read("results/run-aggregates.json"))
        frozen_analysis = json.loads(read("results/analysis.json"))
        if receipt["technicalFixture"] or receipt["sourceCommit"] != SOURCE:
            raise ValueError("正式 release 身份不符")
        if pending["prespecifiedPairCandidates"] != frozen_analysis["predeclaredPairs"]:
            raise ValueError("登记配对与冻结分析不一致")
        assets, entries, logical = {}, [], {}
        for shard_id, label in SHARDS.items():
            filename = shard_id + ".json"
            source = "results/v2/" + filename
            raw = read(source)
            bundle = json.loads(raw)
            original = next(
                row for row in shard_index["shards"] if row["file"] == filename
            )
            if (
                bundle["bundleId"] != shard_id
                or sha(raw) != original["sha256"]
                or len(raw) != original["bytes"]
            ):
                raise ValueError(f"分片身份不符：{shard_id}")
            assets[PUBLIC / filename] = raw
            for run in bundle["runs"]:
                previous = logical.setdefault(run["id"], run)
                if previous != run:
                    raise ValueError(f"跨分片复用 Run 不一致：{run['id']}")
            entries.append(
                {
                    "id": shard_id,
                    "label": label,
                    "file": filename,
                    "archiveEntry": source,
                    "bytes": len(raw),
                    "sha256": sha(raw),
                }
            )
        totals = {
            k: sum(r["budget"]["totals"][k] for r in logical.values())
            for k in (
                "optimizerUpdates",
                "processedPositions",
                "trainDenseMatmulEstimate",
                "trainIdealCausalMatmulEstimate",
            )
        }
        pairs_by_shard = {}
        for shard_id in SHARDS:
            cohort = shard_id.rsplit("-", 2)[0]
            is_control = "-controls-" in shard_id
            pairs_by_shard[shard_id] = [
                p
                for p in pending["prespecifiedPairCandidates"]
                if p["cohort"] == cohort
                and (p["role"] == "mechanism descriptive") == is_control
            ]
        if sum(map(len, pairs_by_shard.values())) != len(
            frozen_analysis["predeclaredPairs"]
        ):
            raise ValueError("存在分片未覆盖的登记配对")
        extra = {
            "pairsByShard": pairs_by_shard,
            "addMulticharacter": {
                run_id: next(
                    row
                    for row in result["strata"]
                    if row["key"] == ["multicharacter", True]
                )
                for run_id, result in aggregates.items()
                if result["task"] == "add"
            },
        }
        sidecars = {
            "baselines.json": read("results/baselines.json"),
            "analysis-inputs.json": encode(extra),
        }
        assets.update({PUBLIC / name: raw for name, raw in sidecars.items()})
        assets[INDEX] = encode(
            {
                "release": {
                    "commit": SOURCE,
                    "tree": TREE,
                    "archiveSha256": ARCHIVE_SHA,
                    "readOnlyArchiveSha256": READ_ONLY_SHA,
                    "manifestSha256": MANIFEST_SHA,
                    "ledgerSha256": LEDGER_SHA,
                    "ci": "https://github.com/meetrust/looplab/actions/runs/47165202614",
                },
                "primaryShard": "vartrack-flops-main-1",
                "memberships": shard_index["totalMemberships"],
                "reusedReferenceIds": shard_index["reusedReferenceIds"],
                "overview": {
                    "plannedRuns": len(pending["runOrder"]),
                    "scoredEndpoints": receipt["scoredEndpoints"],
                    "testTraces": receipt["testTraces"],
                    **totals,
                    "ledgerEntries": resources["finalEntries"],
                    "ledgerSeconds": resources["matrixTotal"],
                },
                "shards": entries,
                "sidecars": {
                    name: {"bytes": len(raw), "sha256": sha(raw)}
                    for name, raw in sidecars.items()
                },
                "inputHashes": {
                    key: hashes[key]
                    for key in (
                        "experiment/test-release-pending.json",
                        "results/run-aggregates.json",
                        "results/analysis.json",
                    )
                },
            }
        )
        return assets


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--check", action="store_true", help="仅核对仓库副本")
    args = parser.parse_args()
    for path, data in inputs(args.archive).items():
        target = REPO / path
        if args.check:
            if target.read_bytes() != data:
                raise ValueError(f"产品副本与归档投影不一致：{path}")
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        print(f"{sha(data)}  {path}")


if __name__ == "__main__":
    main()
