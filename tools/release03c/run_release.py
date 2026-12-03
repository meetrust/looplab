"""Reproduce the pre-release fixtures and record each authorized supervisor invocation."""

import argparse
import datetime
import os
import subprocess
import time

from release_gate import (
    EVIDENCE,
    RELEASE,
    SCIENCE,
    SOURCE,
    STUDY,
    candidate,
    digest,
    require,
    verify_gate,
    write_once,
)

PYTHON = "/private/tmp/looplab-phase03a/python/.venv/bin/python"
TOOLS = SOURCE / "tools/release03c"
ENGINEERING = RELEASE / "engineering"


def environment():
    return {
        "PATH": "/usr/bin:/bin:/opt/homebrew/bin",
        "PYTHONPATH": str(SCIENCE / "python/src"),
        "PYTHONHASHSEED": "0",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTORCH_ENABLE_MPS_FALLBACK": "0",
        "OMP_NUM_THREADS": "1",
        "VECLIB_MAXIMUM_THREADS": "1",
        "LC_ALL": "en_US.UTF-8",
    }


def utc():
    return datetime.datetime.now(datetime.UTC).isoformat()


def fixtures():
    head, _, _ = candidate()
    commands = {
        name: [
            PYTHON,
            "-B",
            "-m",
            "pytest",
            "-p",
            "no:cacheprovider",
            "-q",
            "-v",
            str(TOOLS / f"test_{name}.py"),
        ]
        for name in ("authority", "custody", "scoring")
    }
    commands["statistics-v2"] = [
        PYTHON,
        "-B",
        "-u",
        str(TOOLS / "export_fixture.py"),
        str(ENGINEERING / "fixed-export-fixture"),
    ]
    suites = {}
    for name, argv in commands.items():
        log = ENGINEERING / f"{name}.log"
        started = utc()
        with log.open("xb") as out:
            status = subprocess.run(
                argv,
                cwd=SOURCE,
                env=environment(),
                stdout=out,
                stderr=subprocess.STDOUT,
                check=False,
            ).returncode
        suites[name] = {
            "argv": argv,
            "cwd": str(SOURCE),
            "exitCode": status,
            "log": log.name,
            "logSha256": digest(log),
            "startedUTC": started,
            "finishedUTC": utc(),
        }
        print(f"{name} exited {status}", flush=True)
        if status:
            write_once(
                EVIDENCE / f"failed-checks-{head}.json",
                {"sourceCommit": head, "suites": suites},
            )
            raise SystemExit(status)
    print(
        write_once(
            EVIDENCE / "technical-checks.json",
            {"sourceCommit": head, "env": environment(), "suites": suites},
        )
    )


def action(name, gate_sha, *, resume=False):
    gate = verify_gate(gate_sha)
    argv = [
        "/usr/bin/caffeinate",
        "-i",
        PYTHON,
        "-B",
        "-u",
        str(TOOLS / "scheduler.py"),
        name,
        "--gate-sha256",
        gate_sha,
    ]
    invocation = name
    if resume:
        require(
            name == "score" and (ENGINEERING / "score-launch.json").is_file(),
            "score launch to resume is missing",
        )
        # Scheduler holds the original ledger lock and validates every existing receipt before selecting any work.
        n = len(list(ENGINEERING.glob("score-resume-*-launch.json"))) + 1
        invocation = f"score-resume-{n:03d}"
    log = ENGINEERING / f"{invocation}-supervisor.log"
    ledger = STUDY / "ledger/resources.json"
    record = {
        "action": name,
        "invocation": invocation,
        "argv": argv,
        "cwd": str(SCIENCE),
        "env": environment(),
        "gateSha256": gate_sha,
        "sourceCommit": gate["sourceCommit"],
        "priorLedgerSha256": digest(ledger),
        "startedUTC": utc(),
    }
    if name == "unseal":
        require(
            record["priorLedgerSha256"] == gate["trainingLedgerSha256"],
            "release requires original training boundary",
        )
    os.umask(0o077)
    start_record = ENGINEERING / f"{invocation}-launch.json"
    require(
        not start_record.exists() and not log.exists(),
        "formal action already registered",
    )
    write_once(start_record, record)
    start = time.monotonic()
    with log.open("xb") as out:
        code = subprocess.run(
            argv,
            cwd=SCIENCE,
            env=environment(),
            stdout=out,
            stderr=subprocess.STDOUT,
            check=False,
        ).returncode
    result = {
        **record,
        "exitCode": code,
        "outerElapsedSeconds": time.monotonic() - start,
        "finishedUTC": utc(),
        "finalLedgerSha256": digest(ledger),
        "supervisorLogSha256": digest(log),
    }
    write_once(ENGINEERING / f"{invocation}-exit.json", result)
    print(f"{name} exit={code}, ledger={result['finalLedgerSha256']}", flush=True)
    return code


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("fixtures", "unseal", "score", "finalize"))
    parser.add_argument("--gate-sha256")
    parser.add_argument(
        "--resume",
        action="store_true",
        help="Resume a recorded score supervisor at its durable ledger boundary",
    )
    args = parser.parse_args()
    require(not args.resume or args.action == "score", "only the score queue can resume")
    require(
        (args.action == "fixtures") == (args.gate_sha256 is None),
        "provide gate SHA for formal actions only",
    )
    if args.action == "fixtures":
        fixtures()
    else:
        raise SystemExit(action(args.action, args.gate_sha256, resume=args.resume))
