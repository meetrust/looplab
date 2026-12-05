"""Archive only public release evidence after all supervised work, final accounting and candidate CI."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from collections import Counter
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from release_finalize import INCOMPLETE, PENDING, RELEASE, REPO, ROOT, write
from release_statistics import digest, read, require, sha

WS = ROOT / "study"
GIB = 1024**3
REPORT = "looplab-phase-03c-final-acceptance.md"
ARCHIVE = "looplab-phase-03c-final-evidence.zip"


def fresh(path, data):
    with path.open("x", encoding="utf-8") as file:
        file.write(data)
    return path


def verify_members(path):
    with ZipFile(path) as arch:
        raw = arch.read("SHA256SUMS").decode().splitlines()
        sums = {n: h for h, n in (line.split("  ", 1) for line in raw)}
        require(len(raw) == len(sums) and sorted(arch.namelist()) == sorted(["SHA256SUMS", *sums]), "zip inventory")
        for n, value in sums.items():
            with arch.open(n) as member:
                require(hashlib.file_digest(member, "sha256").hexdigest() == value, n)
        return len(sums)


def resource_report(pre, post, order):
    old, full = pre["invocations"], post["invocations"]
    require(len(old) == 538 and full[:538] == old, "immutable training ledger")
    release = full[538:]
    require(
        [r["id"] for r in release if r["exitCode"] == 0] == order
        and all(r["state"] == "finished" and r["exitCode"] in (0, 75) and not r["stopReason"] for r in release),
        "successful release order or unexplained stop",
    )
    retry_ids = set()
    for i, row in enumerate(release):
        if row["exitCode"] == 75:
            unit = row["id"]
            require(
                unit in order[1:-1]
                and unit not in retry_ids
                and i + 1 < len(release)
                and release[i + 1]["id"] == unit
                and release[i + 1]["exitCode"] == 0,
                "invalid technical scoring retry",
            )
            retry_ids.add(unit)
    by_run = Counter()
    for r in full:
        by_run[r["id"]] += r["chargedWallSec"]
    require(all(v <= 240 for r, v in by_run.items() if not r.startswith("@")), "logical run time cap")
    total = sum(r["chargedWallSec"] for r in full)
    require(
        total <= 14400 and all(0 <= r["chargedWallSec"] <= r["reservedWallSec"] for r in release), "actual time limit"
    )
    return {
        "training": sum(r["chargedWallSec"] for r in old),
        "release": sum(r["chargedWallSec"] for r in release),
        "unseal": release[0]["chargedWallSec"],
        "scoring": sum(r["chargedWallSec"] for r in release[1:-1]),
        "finalize": release[-1]["chargedWallSec"],
        "matrixTotal": total,
        "remaining": 14400 - total,
        "originalEntries": len(old),
        "technicalRetryUnits": sorted(retry_ids),
        "technicalRetrySeconds": sum(r["chargedWallSec"] for r in release if r["exitCode"] == 75),
        "finalEntries": len(full),
        "byUnit": dict(by_run),
        "observedWorkerPeakRssBytes": max(r["peakSampledRssBytes"] for r in release),
        "observedResearchPeakBytes": max(r["peakResearchBytes"] for r in release),
        "minimumPrelaunchFreeDiskBytes": min(r["before"]["freeDiskBytes"] for r in release),
    }


def pct(v):
    return "缺失" if v is None else f"{100 * v:.3f}"


def report(stats, baselines, outputs, ledger, source, counts, ci_url, pending):
    p = stats["primary"]
    direction = {
        "indeterminate": "有效配对少于三组，方向不可判定。",
        "not-supported": "该设置下，配对均值未支持预注册的正向假设。",
        "supported": "该设置下，配对均值支持预注册的正向描述性假设。",
    }[p["direction"]]
    lines = [
        "# LoopLab PHASE 03-C 正式科研交验",
        "",
        f"**89 个第 300 步终点完成正式 Test**，共 {outputs['testTraces']:,} 条 prompt-only greedy 生成记录。"
        f"唯一主要对照的配对平均差值为 {pct(p['mean'])} 个百分点。{direction}",
        "",
        "## 唯一主要对照",
        "",
        "Vartrack 的 FLOPs 匹配队列按 seed 比较 D_loop_moe − A_dense，先对 OOD hops 5、6、8 的严格 EM 等权汇总。"
        "表中单元格列出成功数/分母，预算误差使用 A 相对于同 seed D 的实际累计 dense 矩阵 FLOPs。",
        "",
        "| Seed | D hop 5、6、8 | A hop 5、6、8 | D−A（百分点） | A 预算误差（%） |",
        "|---:|---|---|---:|---:|",
    ]
    for row in p["pairs"]:
        sides = [
            "、".join(f"{e['successCount']}/{e['sampleCount']}" for e in row[k]) or "缺失"
            for k in ("leftCounts", "rightCounts")
        ]
        lines.append(
            f"| {row['seed']} | {sides[0]} | {sides[1]} | {pct(row['difference'])}"
            f" | {pct(row['rightMatching']['targetActualRelativeError'])} |"
        )
    lines += [
        "",
        f"有效 n={p['n']}/{p['plannedPairs']}。均值 {pct(p['mean'])}"
        f"、样本 SD {pct(p['sampleSD'])}、SEM {pct(p['sem'])}，单位均为百分点。"
        "配对及排除原因逐项见 analysis.json。结果适用于本合成任务、模型容量和训练设置。",
        "",
        "## 次要与机制对照",
        "",
        "各层、训练 seed 的成功数/分母、均值、样本 SD、SEM 和缺失配对保存在 analysis.json。下表呈现"
        "预注册 Vartrack OOD 三个 hop 等权 EM 的各组配对均值。不同模式共用的 D 参考保留其原始身份。",
        "",
        "| 匹配组 | 配对（左减右） | 有效 n | 均值（百分点） | 样本 SD | SEM |",
        "|---|---|---:|---:|---:|---:|",
    ]
    for row in stats["contrasts"]:
        if row["measurement"] == "OOD-equal-hop":
            lines.append(
                f"| {row['cohort']} | {row['leftVariant']} − {row['rightVariant']} | "
                f"{row['n']} | {pct(row['mean'])} | {pct(row['sampleSD'])} | {pct(row['sem'])} |"
            )
    lines += [
        "",
        "Add 的逐位数 carry/no-carry 和多字符 EM，以及 Parens 的逐长度 easy/hard 分组按 seed 配对。"
        "下面分别列出各任务每个预注册严格 EM 对照的配对汇总。",
        "",
        "| 匹配组 | 配对 | 分层 | 有效 n | 均值（百分点） | 样本 SD | SEM |",
        "|---|---|---|---:|---:|---:|---:|",
    ]
    for row in stats["contrasts"]:
        if row["cohort"] in ("add-data", "parens-data"):
            lines.append(
                f"| {row['cohort']} | {row['leftVariant']} − {row['rightVariant']} | {row['measurement']}"
                f" | {row['n']} | {pct(row['mean'])} | {pct(row['sampleSD'])} | {pct(row['sem'])} |"
            )
    vt = next(r for r in baselines["vartrack"] if r["key"] == ["all"])
    pc = next(r for r in baselines["parens"] if r["key"] == ["all"])
    lines += [
        "",
        "## 规则基线与缺失",
        "",
        f"Vartrack 第一个数字赋值在正式 Test 上为 {vt['firstNumeric']}/{vt['sampleCount']}，被引用数字根为 "
        f"{vt['referencedRoot']}/{vt['sampleCount']}。后者在正式 validation 上为 896/896。当前任务允许此捷径，"
        "因而长度外推结果不能单独证明通用多跳推理。干扰项位置、数值与答案是否相同、hop 及其交叉层见 baselines.json。",
        "",
        f"Parens 的左右括号计数相等规则为 {pc['countOnly']}/{pc['sampleCount']}。",
    ]
    for row in baselines["parens"]:
        if row["key"][0] == "difficulty":
            lines.append(f"- {row['key'][1]} 为 {row['countOnly']}/{row['sampleCount']}。")
    lines += [
        "",
        f"第 81 条 {INCOMPLETE} 原状态 paused、attempt-0001、150 步 Checkpoint 及 240 秒原账均保留。"
        "资源上限终止，300 步缺失，V2 记 failed 且 final=null。Parens 的 D−A 对照缺该 seed。",
        "",
        "## 资源、证据与门禁",
        "",
        f"原训练 {ledger['training']:.6f} 秒。本次解封 {ledger['unseal']:.6f} 秒、正式评分 {ledger['scoring']:.6f} 秒、"
        f"统计与双端验证 {ledger['finalize']:.6f} 秒，共 {ledger['release']:.6f} 秒。"
        f"矩阵累计 {ledger['matrixTotal']:.6f}/14,400 秒，余额 {ledger['remaining']:.6f} 秒。"
        "资源账保留每个 worker 的 RSS 采样；TypeScript 子进程和 "
        "Python+Node 的 RSS 单独按约 100 ms 采样，详见分片索引。",
        "",
        f"冻结 release 源码 {source}。六个 V2 分片均经 Python 和 TypeScript 实际验证。"
        "93 个分片成员对应 90 个逻辑 run，包括 3 个跨分片复用的 D 参考。完整训练用量为 "
        f"{pending['actualCommittedUpdatesAllAttempts']:,}"
        " 次更新。训练和 Test 的环境、指纹、真实调用及完整账本随证据包归档。"
        f" [候选工程 CI]({ci_url})",
        "",
        "| 门禁 | 实际记录 |",
        "|---|---|",
        "| C-G01 | 固定研究 profile、原始密文与有序承诺、受控解封后的结构/求解器/排除集/分层核验见 "
        "custody-verification.json。 |",
        "| C-G02 | 8,396,034 参数参考模型的连续与恢复三步路径独立验收已通过，340 项 "
        "Tensor 精确一致、28/28 推理一致。Linux 附加连续路径受工具时间限制，见原始训练验收。 |",
        "| C-G03 | 三种匹配使用预设 1% 阈值及按种子的同序数据流；全部实际计数、计划与实际误差见 V2 分片和配对分析。 |",
        f"| C-G04 | 90 个原始身份保留；89 个终点共 {sum(counts.values()):,} 条正式 Test 生成，1 个资源终止。 |",
        f"| C-G05 | 主要对照有效 n={p['n']}，已报告全部预注册次要、机制对照和缺失原因。 |",
        "| C-G06 | 六片双端验证、候选提交、原始/最终账本、命令、收据和哈希见本交验包。"
        "两项原 WebKit 间歇风险及首轮日志沿用旧包。 |",
        "",
        "原始逐例轨迹与 Test 明文保存在本机受控目录。公开包仅提供聚合、分层、承诺及可复核代码。",
    ]
    return "\n".join(lines) + "\n"


def regular(path):
    require(path.is_file() and path.resolve() == path and not path.is_symlink(), "unsafe input path")
    return path


def archive_footprint(stage):
    paths = [ROOT, PENDING.parent, PENDING.parent.with_name("phase-03c-training"), stage]
    historical_review = Path("/private/tmp/looplab-phase03c-crosscheck")
    if historical_review.exists():
        paths.append(historical_review)
    seen = set()
    total = 0
    for root in paths:
        for folder, _, names in os.walk(root, followlinks=False):
            for name in names:
                stat_result = (Path(folder) / name).lstat()
                key = (stat_result.st_dev, stat_result.st_ino)
                if key not in seen:
                    seen.add(key)
                    total += max(stat_result.st_size, stat_result.st_blocks * 512)
    return total


def safe_verification(value):
    secret = {
        "answer",
        "answers",
        "prompt",
        "prompts",
        "promptId",
        "promptIds",
        "generatedIds",
        "traces",
        "salt",
        "privateKey",
        "seedSalt",
        "recoveryPhrase",
        "secretKey",
        "raw",
        "payload",
        "rows",
    }
    if isinstance(value, dict):
        require(not secret.intersection(value), "private field in public verification")
        for child in value.values():
            safe_verification(child)
    elif isinstance(value, list):
        for child in value:
            safe_verification(child)


def main(dest, engineering_list, ci_url):
    from release_gate import verify_gate
    from scheduler import FINALIZE, UNSEAL, inspect_ledger

    require(not dest.exists() and dest.parent.is_dir(), "choose fresh durable output directory")
    ev, eng, results = RELEASE / "evidence", RELEASE / "engineering", RELEASE / "results"
    gate_sha = sha(ev / "gate.json")
    gate = verify_gate(gate_sha)
    source = gate["sourceCommit"]
    pending = read(PENDING)
    data = read(results / "result-receipt.json")
    require(
        not data["technicalFixture"] and data["sourceCommit"] == source and data["gateSha256"] == gate_sha,
        "real results",
    )
    prior = read(ev / "training-ledger.json")
    post = read(WS / "ledger/resources.json")
    order = [UNSEAL, *pending["checkpointEligibleRuns"], FINALIZE]
    rows = inspect_ledger(post, gate_sha, order)
    ledger = resource_report(prior, post, order)
    require(len(rows) == 91 + len(ledger["technicalRetryUnits"]), "supervised release history")
    require(re.fullmatch(r"https://github\.com/meetrust/looplab/actions/runs/\d+", ci_url), "CI identity")
    stage = Path(tempfile.mkdtemp(prefix=".final-delivery-", dir=dest.parent))
    with tempfile.TemporaryDirectory(dir=RELEASE, prefix="public-archive-") as tmp_name:
        tmp = Path(tmp_name)
        members = {}

        def add(key, path):
            require(key not in members, "duplicate member")
            members[key] = regular(path)

        for key in ("approval.md", "gate.json", "training-ledger.json", "technical-checks.json"):
            add("release/" + key, ev / key)
        add("resources/final-ledger.json", WS / "ledger/resources.json")
        add("experiment/training-manifest.json", WS / "experiment/manifest.json")
        add("experiment/test-release-pending.json", PENDING)
        add("experiment/checkpoint-index.json", PENDING.parent / "checkpoint-index.json")
        for key in ("authority", "custody", "scoring", "statistics-v2"):
            add("engineering/" + key + ".log", eng / (key + ".log"))
        resume_files = sorted(eng.glob("score-resume-*-launch.json"))
        resumes = [f"score-resume-{i:03d}" for i in range(1, len(resume_files) + 1)]
        require([p.name for p in resume_files] == [r + "-launch.json" for r in resumes], "resume numbering")
        windows = ["unseal", "score", *resumes, "finalize"]
        boundary = gate["trainingLedgerSha256"]
        for window in windows:
            start = read(regular(eng / (window + "-launch.json")))
            end = read(regular(eng / (window + "-exit.json")))
            log = regular(eng / (window + "-supervisor.log"))
            require(
                start["gateSha256"] == gate_sha
                and start["sourceCommit"] == source
                and start["invocation"] == window
                and start["priorLedgerSha256"] == boundary
                and all(end[k] == v for k, v in start.items())
                and end["supervisorLogSha256"] == sha(log)
                and (end["exitCode"] == 0 or (start["action"] == "score" and window != windows[-2])),
                "outer release settlement",
            )
            boundary = end["finalLedgerSha256"]
            for name in ("launch.json", "supervisor.log", "exit.json"):
                base = window + "-" + name
                add("engineering/" + base, eng / base)
        require(boundary == sha(WS / "ledger/resources.json"), "last supervisor settlement")
        ci = eng / "ci"
        summary = read(regular(ci / "engineering-summary.json"))
        remote = summary["remote"]
        require(
            summary["candidate"] == source
            and summary["status"] == "passed"
            and all(x["exitCode"] == 0 and x["candidate"] == source for x in summary["local"])
            and remote["candidate"] == source
            and remote["status"] == "completed"
            and remote["conclusion"] == "success"
            and remote["url"] == ci_url
            and len(remote["jobs"]) == 4,
            "actual fixed local and cloud CI",
        )
        ci_inputs = set(read(engineering_list))
        require(
            "engineering-summary.json" in ci_inputs and "remote-summary.json" in ci_inputs,
            "engineering summaries missing",
        )
        for group in ("science", "web", "webkit", "chromium"):
            require("candidate-" + group + "-commands.json" in ci_inputs, "command registry missing")
        for row in [*summary["local"], *remote["jobs"]]:
            require(
                row["log"] in ci_inputs and sha(regular(ci / row["log"])) == row.get("logSha256", row.get("sha256")),
                "CI log binding",
            )
        for name in sorted(ci_inputs):
            require(
                isinstance(name, str)
                and Path(name).name == name
                and re.fullmatch(r"[a-zA-Z0-9._-]+", name)
                and Path(name).suffix in (".json", ".log", ".ndjson", ".py", ".txt"),
                "public CI basename",
            )
            add("engineering/ci/" + name, ci / name)
        expected_results = {
            "analysis.json",
            "baselines.json",
            "run-aggregates.json",
            "trace-commitments.json",
            "v2-shard-index.json",
        }
        expected_results |= {
            "v2/" + s["id"] + ".json" for s in read(WS / "experiment/manifest.json")["v2BundleLayout"]["shards"]
        }
        require(set(data["sha256"]) == expected_results, "approved result set")
        for n, h in data["sha256"].items():
            f = regular(results / n)
            require(sha(f) == h, "result file changed")
            add("results/" + n, f)
        add("results/result-receipt.json", results / "result-receipt.json")
        proof = regular(RELEASE / "private/verified-test/verification.json")
        proof_data = read(proof)
        safe_verification(proof_data)
        require(proof_data["gateSha256"] == gate_sha and proof_data["uniqueTestPrompts"] == 2688, "custody proof")
        add("release/custody-verification.json", proof)
        aggregates = read(results / "run-aggregates.json")
        anchor = read(results / "trace-commitments.json")
        receipts = []
        for row in rows:
            unit = row["id"]
            private_log = regular(RELEASE / "private/worker-logs" / row["log"])
            proof_path = regular(private_log.with_suffix(".receipt.json"))
            proof_row = read(proof_path)
            require(
                proof_row["unit"] == unit
                and proof_row["ledgerRowSha256"] == digest(row)
                and proof_row["logSha256"] == sha(private_log),
                "settled release receipt",
            )
            add("release/worker-receipts/" + proof_path.name, proof_path)
            if row["exitCode"] == 75:
                failure = regular(private_log.with_suffix(".failure.json"))
                require(
                    set(proof_row) == {"unit", "ledgerRowSha256", "logSha256", "failureSha256"}
                    and proof_row["failureSha256"] == sha(failure),
                    "technical failure receipt",
                )
                diagnosis = read(failure)
                safe_verification(diagnosis)
                add("release/technical-failures/" + failure.name, failure)
                receipts.append(
                    {
                        "unit": unit,
                        "exitCode": 75,
                        "workerLogSha256": sha(private_log),
                        "rawLogPublic": False,
                        "failureSha256": sha(failure),
                    }
                )
                continue
            require(
                set(proof_row) == {"unit", "ledgerRowSha256", "logSha256", "artifactSha256"},
                "successful release receipt",
            )
            lines = private_log.read_bytes().splitlines()
            raw_result = json.loads(lines[-1])
            require(
                set(raw_result) == {"unit", "sha256"}
                and raw_result["sha256"] == proof_row["artifactSha256"]
                and raw_result["unit"] == unit
                and bool(re.fullmatch(r"[0-9a-f]{64}", raw_result["sha256"])),
                "worker receipt",
            )
            if unit in anchor:
                require(raw_result["sha256"] == anchor[unit]["testScoreArtifactSha256"], "score receipt")
            record = {
                "unit": unit,
                "artifactSha256": raw_result["sha256"],
                "actualRawLogSha256": sha(private_log),
                "log": row["log"],
            }
            if all(
                line.startswith(b"git: warning: confstr() failed with code 5:") or not line.strip()
                for line in lines[:-1]
            ):
                add("release/worker-logs/" + row["log"], private_log)
                record["rawLogPublic"] = True
            else:
                record["rawLogPublic"] = False
            receipts.append(record)
        write(tmp / "worker-receipts.json", receipts)
        add("release/worker-receipts.json", tmp / "worker-receipts.json")
        write(tmp / "resource-summary.json", ledger)
        add("resources/resource-summary.json", tmp / "resource-summary.json")
        index = read(PENDING.parent / "checkpoint-index.json")
        archive_refs = {
            "baseDirectory": "relative to phase-03c-supplement",
            "shards": index["shards"],
            "trainingPackageSha256": "f54474d1b24997c500d43fa73b1b8d5ea845a4558c2e43900991b42b190497aa",
            "supplementPackageSha256": "8283cffa9da73944f12e00e07ee17fbaacb56ba75f7ce493d9dd5e784243bdc0",
        }
        write(tmp / "prior-archive-identities.json", archive_refs)
        add("prior/archive-identities.json", tmp / "prior-archive-identities.json")
        bundle = tmp / "release-source.bundle"
        subprocess.run(["git", "-C", str(REPO), "bundle", "create", str(bundle), "HEAD"], check=True)
        subprocess.run(["git", "-C", str(REPO), "bundle", "verify", str(bundle)], check=True)
        heads = subprocess.check_output(["git", "bundle", "list-heads", str(bundle)], text=True)
        require(source in heads, "source bundle")
        add("source/release-source.bundle", bundle)
        for n, h in gate["releaseFiles"].items():
            require(sha(regular(REPO / n)) == h, "release entry source")
            add("source/" + n, REPO / n)
        counts = Counter()
        for v in aggregates.values():
            counts[v["task"]] += v["sampleCount"]
        require(counts == {"vartrack": 59136, "add": 9216, "parens": 11264}, "full Test counts")
        md = fresh(
            stage / REPORT,
            report(
                read(results / "analysis.json"),
                read(results / "baselines.json"),
                data,
                ledger,
                source,
                counts,
                ci_url,
                pending,
            ),
        )
        add(REPORT, md)
        archive = stage / ARCHIVE
        upper_bound = sum(f.stat().st_size for f in members.values()) + 1024**2
        require(shutil.disk_usage(stage).free - upper_bound > 20 * GIB, "storage reserve")
        require(archive_footprint(stage) + upper_bound < 10 * GIB, "research archive ceiling")
        with ZipFile(archive, "x", compression=ZIP_DEFLATED, compresslevel=3, allowZip64=True) as z:
            hashes = {}
            for n, f in sorted(members.items()):
                z.write(f, n)
                hashes[n] = sha(f)
            z.writestr("SHA256SUMS", "".join(f"{v}  {n}\n" for n, v in hashes.items()))
        count = verify_members(archive)
        receipt = {
            "status": "awaiting-independent-acceptance",
            "sourceCommit": source,
            "gateSha256": gate_sha,
            "membersVerified": count,
            "files": {f.name: sha(f) for f in (archive, md)},
            "resourceLedgerSha256": sha(WS / "ledger/resources.json"),
            "publicScores": 89,
            "missingEndpoint": INCOMPLETE,
            "publicCaseTraces": 0,
        }
        receipt["finalEvidenceFootprintBytesBeforeReceipt"] = archive_footprint(stage)
        receipt["finalFreeDiskBytesBeforeReceipt"] = shutil.disk_usage(stage).free
        require(
            receipt["finalEvidenceFootprintBytesBeforeReceipt"] + 1024**2 < 10 * GIB
            and receipt["finalFreeDiskBytesBeforeReceipt"] > 20 * GIB,
            "final disk allowance",
        )
        write(stage / "DELIVERY-SHA256.json", receipt)
    stage.rename(dest)
    print(json.dumps(receipt, sort_keys=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument(
        "--engineering-list", required=True, type=Path, help="Explicit public basenames under release/engineering/ci."
    )
    parser.add_argument("--ci-url", required=True)
    args = parser.parse_args()
    main(args.out.resolve(), args.engineering_list, args.ci_url)
