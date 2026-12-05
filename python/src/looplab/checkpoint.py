"""LoopLab's restricted training checkpoint format and safe CPU loader."""

from __future__ import annotations

import io
import math
import os
import pickle
import pickletools
import platform
import random
import re
import stat
import tempfile
import zipfile
from collections import OrderedDict
from collections.abc import Callable
from pathlib import Path

import numpy as np
import torch
from torch import Tensor

from .config import MAX_SAFE_INTEGER, REFERENCE, ModelConfig, count_parameters
from .model import LoopLM
from .utils import device_label

CHECKPOINT_VERSION = "looplab-checkpoint-v2"
MAX_CHECKPOINT_BYTES = 256 * 1024**2
MAX_METADATA_BYTES = 16 * 1024**2
MAX_ARCHIVE_RECORDS = 8192
MAX_VALUE_NODES = 2_000_000
MAX_TRAINING_STEPS = 100_000

_DTYPES = {"float16": torch.float16, "bfloat16": torch.bfloat16, "float32": torch.float32, "float64": torch.float64}
_STORAGE_WIDTHS = {
    "ByteStorage": 1,
    "HalfStorage": 2,
    "BFloat16Storage": 2,
    "FloatStorage": 4,
    "DoubleStorage": 8,
    "LongStorage": 8,
}
# torch.save protocol 2 with plain containers and ordinary contiguous tensors.
_OPCODES = {
    "PROTO",
    "STOP",
    "MARK",
    "NONE",
    "NEWTRUE",
    "NEWFALSE",
    "BININT",
    "BININT1",
    "BININT2",
    "LONG1",
    "LONG4",
    "BINFLOAT",
    "BINUNICODE",
    "EMPTY_DICT",
    "EMPTY_LIST",
    "EMPTY_TUPLE",
    "TUPLE",
    "TUPLE1",
    "TUPLE2",
    "TUPLE3",
    "SETITEM",
    "SETITEMS",
    "APPEND",
    "APPENDS",
    "BINPUT",
    "LONG_BINPUT",
    "BINGET",
    "LONG_BINGET",
    "GLOBAL",
    "BINPERSID",
    "REDUCE",
}
_ENVELOPE = {"version", "config", "plan", "data", "step", "history", "metrics", "runtime", "model", "optimizer", "rng"}
_PLAN_KEYS = {
    "steps",
    "batch_size",
    "lr",
    "min_lr_ratio",
    "warmup",
    "weight_decay",
    "grad_clip",
    "eval_every",
    "eval_batches",
    "seed",
    "device",
    "scheduleHorizon",
    "schedule",
    "optimizer",
}
_RNG_KEYS = {"python", "numpy", "torchCpu", "train", "validation", "device"}
_RUNTIME_KEYS = {
    "dtype",
    "device",
    "deviceLabel",
    "torch",
    "numpy",
    "python",
    "os",
    "machine",
    "cpuThreads",
    "interopThreads",
    "deterministic",
    "deterministicWarnOnly",
    "cuda",
    "cudnn",
}
_ARCHIVE_FILES = {"data.pkl", "version", "byteorder", ".data/serialization_id", ".format_version", ".storage_alignment"}


class CheckpointError(ValueError):
    """Checkpoint format, integrity or compatibility failure."""


class _TensorMetadata(pickle.Unpickler):
    """Check storage references and tensor extents without constructing any tensors."""

    def __init__(self, data: bytes, sizes: dict[str, int]) -> None:
        super().__init__(io.BytesIO(data))
        self.sizes = sizes

    def find_class(self, module: str, name: str):
        if module == "torch" and name in _STORAGE_WIDTHS:
            return _STORAGE_WIDTHS[name]
        if (module, name) == ("torch._utils", "_rebuild_tensor_v2"):
            return self._tensor
        if (module, name) == ("collections", "OrderedDict"):
            return OrderedDict
        raise CheckpointError(f"checkpoint contains unsupported pickle type {module}.{name}")

    def persistent_load(self, item):
        if type(item) is not tuple or len(item) != 5:
            raise CheckpointError("invalid checkpoint storage reference")
        kind, width, key, location, count = item
        if (
            kind != "storage"
            or type(width) is not int
            or width not in _STORAGE_WIDTHS.values()
            or type(key) is not str
            or type(location) is not str
            or re.fullmatch(r"cpu|mps(?::0)?|cuda:[0-9]{1,3}", location) is None
            or type(count) is not int
            or not 1 <= count <= MAX_CHECKPOINT_BYTES
            or self.sizes.get(f"data/{key}") != count * width
        ):
            raise CheckpointError("checkpoint storage extent or location disagrees with archive")
        return count

    @staticmethod
    def _tensor(storage, offset, shape, stride, requires_grad, hooks):
        if (
            type(storage) is not int
            or type(shape) is not tuple
            or type(stride) is not tuple
            or len(shape) != len(stride)
            or len(shape) > 4
            or any(type(n) is not int or not 1 <= n <= storage for n in shape)
            or math.prod(shape) != storage
            or type(offset) is not int
            or offset != 0
            or requires_grad is not False
            or type(hooks) is not OrderedDict
            or hooks
        ):
            raise CheckpointError("invalid checkpoint Tensor extent or metadata")
        expected = 1
        for size, actual in zip(reversed(shape), reversed(stride), strict=True):
            if type(actual) is not int or actual != expected:
                raise CheckpointError("checkpoint tensors must be contiguous")
            expected *= size


def _preflight(stream: io.BufferedReader | io.BufferedRandom, *, trusted_legacy: bool = False) -> None:
    file_info = os.fstat(stream.fileno())
    if not stat.S_ISREG(file_info.st_mode) or not 0 < file_info.st_size <= MAX_CHECKPOINT_BYTES:
        raise CheckpointError("checkpoint must be a regular file within the size limit")
    with zipfile.ZipFile(stream) as archive:
        members = archive.infolist()
        if not 1 <= len(members) <= MAX_ARCHIVE_RECORDS:
            raise CheckpointError("checkpoint archive record limit exceeded")
        prefix = members[0].filename.split("/", 1)[0] + "/"
        sizes = {}
        for member in members:
            name = member.filename.removeprefix(prefix)
            if (
                name == member.filename
                or name in sizes
                or member.compress_type != zipfile.ZIP_STORED
                or member.flag_bits & 1
                or member.file_size != member.compress_size
                or (name not in _ARCHIVE_FILES and re.fullmatch(r"data/[0-9]{1,8}", name) is None)
            ):
                raise CheckpointError("invalid checkpoint archive member")
            sizes[name] = member.file_size
        if sum(sizes.values()) > file_info.st_size or not 0 < sizes.get("data.pkl", 0) <= MAX_METADATA_BYTES:
            raise CheckpointError("checkpoint archive size limit exceeded")
        data = archive.read(prefix + "data.pkl")
        memo_size = 0
        for index, (op, argument, position) in enumerate(pickletools.genops(data)):
            if (
                index > MAX_VALUE_NODES
                or (op.name not in _OPCODES and not (trusted_legacy and op.name == "BUILD"))
                or (index == 0 and (op.name != "PROTO" or argument != 2))
                or (op.name == "STOP" and position != len(data) - 1)
                or (type(argument) is int and argument.bit_length() > 64)
                or (type(argument) is str and len(argument) > MAX_METADATA_BYTES)
            ):
                raise CheckpointError("unsupported checkpoint pickle encoding")
            if op.name in {"BINPUT", "LONG_BINPUT"}:
                if argument != memo_size:
                    raise CheckpointError("non-consecutive checkpoint pickle memo")
                memo_size += 1
            if op.name in {"BINGET", "LONG_BINGET"} and argument >= memo_size:
                raise CheckpointError("invalid checkpoint pickle memo reference")
        metadata = _TensorMetadata(data, sizes).load()
        if type(metadata) is not dict or (trusted_legacy and "version" in metadata):
            raise CheckpointError("invalid unversioned checkpoint")
        if not trusted_legacy and metadata.get("version") != CHECKPOINT_VERSION:
            raise CheckpointError("unsupported checkpoint version; legacy migration requires a trusted source")
        if archive.testzip() is not None:
            raise CheckpointError("checkpoint archive failed its CRC integrity check")
    stream.seek(0)


def _restricted(value, *, reading: bool) -> None:
    nodes = 0

    def validate(item, depth: int) -> None:
        nonlocal nodes
        nodes += 1
        if nodes > MAX_VALUE_NODES or depth > 32:
            raise CheckpointError("checkpoint value resource limit exceeded")
        kind = type(item)
        if kind in (float, int, str):
            if (
                (kind is float and not math.isfinite(item))
                or (kind is int and abs(item) > MAX_SAFE_INTEGER)
                or (kind is str and len(item) > MAX_METADATA_BYTES)
            ):
                raise CheckpointError("checkpoint scalar is outside the permitted range")
        elif kind in (list, tuple):
            for member in item:
                validate(member, depth + 1)
        elif kind is dict:
            for key, member in item.items():
                if type(key) not in (str, int):
                    raise CheckpointError("invalid checkpoint field key")
                validate(key, depth + 1)
                validate(member, depth + 1)
        elif kind is Tensor:
            if (
                (reading and item.device.type != "cpu")
                or item.layout != torch.strided
                or item.is_quantized
                or item.requires_grad
                or not item.is_contiguous()
                or item.storage_offset() != 0
                or item.dtype not in (*_DTYPES.values(), torch.uint8, torch.int64)
                or not 0 < item.nbytes == item.untyped_storage().nbytes() <= MAX_CHECKPOINT_BYTES
                or (item.is_floating_point() and not bool(torch.isfinite(item).all()))
            ):
                raise CheckpointError("invalid or non-finite checkpoint Tensor")
        elif item is not None and kind is not bool:
            raise CheckpointError(f"unsupported checkpoint value type: {kind.__name__}")

    validate(value, 0)


def _require_int(value, label: str, minimum: int, maximum: int) -> None:
    if type(value) is not int or not minimum <= value <= maximum:
        raise CheckpointError(f"invalid checkpoint {label}")


def _require_fields(value, label: str, fields: set[str]) -> None:
    if type(value) is not dict or value.keys() != fields:
        raise CheckpointError(f"invalid checkpoint {label} fields")


def _runtime(model: LoopLM) -> dict:
    parameter = next(model.parameters())
    device = parameter.device
    return {
        "dtype": str(parameter.dtype).removeprefix("torch."),
        "device": str(device),
        "deviceLabel": device_label(device),
        "torch": str(torch.__version__),
        "numpy": str(np.__version__),
        "python": platform.python_version(),
        "os": platform.platform(),
        "machine": platform.machine(),
        "cpuThreads": torch.get_num_threads(),
        "interopThreads": torch.get_num_interop_threads(),
        "deterministic": torch.are_deterministic_algorithms_enabled(),
        "deterministicWarnOnly": torch.is_deterministic_algorithms_warn_only_enabled(),
        "cuda": torch.version.cuda if device.type == "cuda" else None,
        "cudnn": torch.backends.cudnn.version() if device.type == "cuda" else None,
    }


def _config(value: dict, dtype: str) -> ModelConfig:
    _require_fields(value, "model configuration", REFERENCE.to_dict().keys())
    try:
        config = ModelConfig.from_dict(value)
        parameter_bytes = count_parameters(config) * torch.empty((), dtype=_DTYPES[dtype], device="cpu").element_size()
    except (TypeError, ValueError, OverflowError) as e:
        raise CheckpointError(f"invalid checkpoint model configuration: {e}") from e
    if parameter_bytes * 3 > MAX_CHECKPOINT_BYTES or config.effective_depth > MAX_ARCHIVE_RECORDS:
        raise CheckpointError("checkpoint model resource limit exceeded")
    return config


def _validate_envelope(state: dict) -> ModelConfig:
    _require_fields(state, "envelope", _ENVELOPE)
    if state["version"] != CHECKPOINT_VERSION:
        raise CheckpointError("unsupported checkpoint version")
    plan = state["plan"]
    _require_fields(plan, "training plan", _PLAN_KEYS)
    _require_int(plan["steps"], "plan steps", 0, MAX_TRAINING_STEPS)
    _require_int(plan["scheduleHorizon"], "schedule horizon", plan["steps"], plan["steps"])
    _require_int(plan["warmup"], "warmup", 0, MAX_TRAINING_STEPS)
    _require_int(plan["seed"], "seed", 0, 2**32 - 1)
    for key in ("batch_size", "eval_every", "eval_batches"):
        _require_int(plan[key], key, 1, MAX_SAFE_INTEGER)
    _require_int(state["step"], "step", 0, plan["steps"])
    _require_fields(plan["optimizer"], "optimizer plan", {"name", "betas", "epsilon"})
    if (
        any(
            type(plan[name]) not in (float, int) or plan[name] < 0
            for name in ("lr", "min_lr_ratio", "weight_decay", "grad_clip")
        )
        or plan["min_lr_ratio"] > 1
        or type(plan["device"]) is not str
        or not plan["device"]
        or plan["schedule"] != "linear-warmup-cosine-v1"
        or plan["optimizer"]["name"] != "adamw"
        or plan["optimizer"]["betas"] != [0.9, 0.95]
        or plan["optimizer"]["epsilon"] != 1e-8
        or type(state["history"]) is not dict
    ):
        raise CheckpointError("invalid checkpoint schedule, optimizer plan or history")
    data = state["data"]
    if type(data) is not dict or type(data.get("protocol")) is not str:
        raise CheckpointError("invalid checkpoint data protocol")
    protocol = data["protocol"]
    fingerprints = {"dataFingerprint", "manifestFingerprint", "tokenizerFingerprint"}
    if protocol in ("task-data-v2", "corpus-data-v2"):
        fingerprints |= {"trainFingerprint", "validationFingerprint", "testFingerprint"}
    elif not protocol.startswith("legacy-"):
        raise CheckpointError("unknown checkpoint data protocol")
    _require_fields(data, "data identity", {"protocol", *fingerprints})
    for field in sorted(fingerprints):
        value = data[field]
        if value is None and protocol.startswith("legacy-"):
            continue
        if type(value) is not str or re.fullmatch(r"[a-f0-9]{64}", value) is None:
            raise CheckpointError(f"invalid checkpoint {field}")
    metrics = state["metrics"]
    if metrics is None and state["step"] == plan["steps"]:
        raise CheckpointError("checkpoint terminal metrics are required at the schedule horizon")
    if metrics is not None:
        _require_fields(
            metrics, "terminal metrics", {"nllTotal", "supervisedPositions", "loss", "perplexity", "batchIds"}
        )
        _require_int(metrics["supervisedPositions"], "validation supervised positions", 1, MAX_SAFE_INTEGER)
        if state["step"] != plan["steps"] or any(
            type(metrics[key]) not in (int, float) or metrics[key] < 0 for key in ("nllTotal", "loss", "perplexity")
        ):
            raise CheckpointError("invalid checkpoint terminal metrics")
        loss = metrics["nllTotal"] / metrics["supervisedPositions"]
        try:
            expected_perplexity = math.exp(loss)
        except OverflowError as e:
            raise CheckpointError("checkpoint terminal perplexity overflow") from e
        if metrics["loss"] != loss or not math.isclose(metrics["perplexity"], expected_perplexity, rel_tol=1e-12):
            raise CheckpointError("checkpoint terminal metrics disagree with NLL and perplexity")
        ids = metrics["batchIds"]
        if (
            type(ids) is not list
            or any(type(value) is not str or re.fullmatch(r"[a-f0-9]{64}", value) is None for value in ids)
            or (not protocol.startswith("legacy-") and (not ids or len(ids) != len(set(ids))))
        ):
            raise CheckpointError("invalid checkpoint terminal validation batch IDs")
    runtime = state["runtime"]
    _require_fields(runtime, "runtime", _RUNTIME_KEYS)
    if (
        type(runtime["dtype"]) is not str
        or runtime["dtype"] not in _DTYPES
        or type(runtime["device"]) is not str
        or re.fullmatch(r"cpu|mps(?::0)?|cuda:[0-9]{1,3}", runtime["device"]) is None
        or any(
            type(runtime[key]) is not str or not runtime[key]
            for key in ("deviceLabel", "torch", "numpy", "python", "os", "machine")
        )
        or type(runtime["deterministic"]) is not bool
        or type(runtime["deterministicWarnOnly"]) is not bool
        or (runtime["cuda"] is not None and type(runtime["cuda"]) is not str)
        or (runtime["cudnn"] is not None and type(runtime["cudnn"]) is not int)
    ):
        raise CheckpointError("unsupported checkpoint runtime")
    _require_int(runtime["cpuThreads"], "CPU thread count", 1, 65536)
    _require_int(runtime["interopThreads"], "interop thread count", 1, 65536)
    _require_fields(state["optimizer"], "optimizer", {"param_groups", "state"})
    _require_fields(state["rng"], "RNG", _RNG_KEYS)
    return _config(state["config"], runtime["dtype"])


def _load(path: Path, *, trusted_legacy: bool) -> dict:
    try:
        # Non-blocking open allows normal files and rejects FIFOs at the regular-file check.
        with open(path, "rb", opener=_open_nonblocking) as stream:
            _preflight(stream, trusted_legacy=trusted_legacy)
            return torch.load(stream, weights_only=True, map_location="cpu")
    except CheckpointError:
        raise
    except (
        OSError,
        EOFError,
        ValueError,
        TypeError,
        RuntimeError,
        OverflowError,
        pickle.UnpicklingError,
        zipfile.BadZipFile,
    ) as e:
        raise CheckpointError(f"cannot load checkpoint {path}: {e}") from e


def _open_nonblocking(path, flags: int) -> int:
    return os.open(path, flags | os.O_NONBLOCK)


def read_checkpoint(path: Path) -> dict:
    """Load bounded ZIP checkpoints on CPU using PyTorch's restricted loader."""
    state = _load(path, trusted_legacy=False)
    _restricted(state, reading=True)
    _validate_envelope(state)
    return state


def read_trusted_legacy_checkpoint(path: Path) -> dict:
    """Read an explicitly trusted A-era archive; still never use unrestricted pickle."""
    state = _load(path, trusted_legacy=True)
    _require_fields(
        state,
        "legacy envelope",
        {"model", "optimizer", "step", "config", "train_config", "history", "data_rng", "torch_rng"},
    )
    if type(state["model"]) is OrderedDict:
        state["model"] = dict(state["model"])
    _restricted(state, reading=True)
    _require_int(state["step"], "legacy step", 0, MAX_TRAINING_STEPS)
    _config(state["config"], "float32")
    return state


def _device_state(device: torch.device) -> Tensor | None:
    if device.type == "cuda":
        return torch.cuda.get_rng_state(device)
    if device.type == "mps":
        if not hasattr(torch.mps, "get_rng_state") or not hasattr(torch.mps, "set_rng_state"):
            raise CheckpointError("this MPS runtime cannot preserve device RNG")
        return torch.mps.get_rng_state()
    return None


def _capture_rng(train_rng: torch.Generator, validation_rng: torch.Generator, device: torch.device) -> dict:
    kind, keys, position, has_gaussian, gaussian = np.random.get_state()
    return {
        "python": random.getstate(),
        "numpy": (kind, keys.tolist(), int(position), int(has_gaussian), float(gaussian)),
        "torchCpu": torch.get_rng_state(),
        "train": train_rng.get_state(),
        "validation": validation_rng.get_state(),
        "device": _device_state(device),
    }


def _validate_rng(state: dict, device: torch.device) -> tuple:
    try:
        version, words, cached_gaussian = state["python"]
        if version != 3 or type(words) is not tuple or len(words) != 625:
            raise ValueError("invalid Python MT19937 state")
        for key in words[:-1]:
            _require_int(key, "Python MT19937 word", 0, 2**32 - 1)
        _require_int(words[-1], "Python MT19937 index", 0, 624)
        if cached_gaussian is not None and type(cached_gaussian) is not float:
            raise ValueError("invalid cached Python Gaussian")
        random.Random().setstate(state["python"])
        kind, keys, position, has_gaussian, gaussian = state["numpy"]
        if kind != "MT19937" or type(keys) is not list or len(keys) != 624:
            raise ValueError("invalid NumPy MT19937 state")
        for key in keys:
            _require_int(key, "NumPy MT19937 word", 0, 2**32 - 1)
        _require_int(position, "NumPy MT19937 index", 0, 624)
        _require_int(has_gaussian, "NumPy Gaussian flag", 0, 1)
        if type(gaussian) is not float:
            raise ValueError("invalid cached NumPy Gaussian")
        numpy_state = (kind, np.array(keys, dtype=np.uint32), position, has_gaussian, gaussian)
        np.random.RandomState().set_state(numpy_state)
        for key in ("torchCpu", "train", "validation"):
            torch.Generator(device="cpu").set_state(state[key])
        current = _device_state(device)
        value = state["device"]
        if current is None:
            if value is not None:
                raise ValueError("unexpected accelerator RNG state")
        elif type(value) is not Tensor or value.shape != current.shape or value.dtype != current.dtype:
            raise ValueError("invalid accelerator RNG tensor")
        elif device.type == "cuda":
            torch.Generator(device=device).set_state(value)
        return numpy_state
    except (TypeError, ValueError, RuntimeError, OverflowError) as e:
        raise CheckpointError(f"invalid checkpoint RNG: {e}") from e


def _install_rng(state: dict, numpy_state: tuple, train_rng, validation_rng, device: torch.device) -> None:
    if device.type == "cuda":
        torch.cuda.set_rng_state(state["device"], device)
    elif device.type == "mps":
        torch.mps.set_rng_state(state["device"])
    random.setstate(state["python"])
    np.random.set_state(numpy_state)
    torch.set_rng_state(state["torchCpu"])
    train_rng.set_state(state["train"])
    validation_rng.set_state(state["validation"])


def _validate_model(state: dict, model: LoopLM) -> None:
    expected = model.state_dict()
    _require_fields(state, "model state", expected.keys())
    for name, template in expected.items():
        value = state[name]
        if type(value) is not Tensor or value.shape != template.shape or value.dtype != template.dtype:
            raise CheckpointError(f"invalid checkpoint model Tensor: {name}")
    if model.config.tie_embeddings and not torch.equal(state["embed.weight"], state["head.weight"]):
        raise CheckpointError("checkpoint tied embedding and output weights disagree")


def _validate_optimizer(
    state: dict,
    model: LoopLM,
    optimizer: torch.optim.Optimizer,
    step: int,
    plan: dict,
    history: dict,
) -> None:
    if not isinstance(optimizer, torch.optim.AdamW):
        raise CheckpointError("unsupported checkpoint optimizer")
    expected = optimizer.state_dict()
    groups = state["param_groups"]
    if type(groups) is not list or len(groups) != len(expected["param_groups"]):
        raise CheckpointError("checkpoint optimizer group count mismatch")
    params = {}
    max_lr = plan["lr"]
    history_lr = history.get("lr")
    last_lr = history_lr[-1] if type(history_lr) is list and history_lr else None
    for group, template, live in zip(groups, expected["param_groups"], optimizer.param_groups, strict=True):
        _require_fields(group, "optimizer group", template.keys())
        for key, value in template.items():
            if key == "lr":
                rate = group[key]
                if (
                    type(rate) not in (float, int)
                    or rate < 0
                    or (rate > max_lr and not math.isclose(rate, max_lr, rel_tol=1e-15, abs_tol=0.0))
                    or (last_lr is not None and rate != last_lr)
                ):
                    raise CheckpointError("invalid checkpoint optimizer learning rate")
            elif type(group[key]) is not type(value) or group[key] != value:
                raise CheckpointError(f"checkpoint optimizer group disagrees with current {key}")
        for key, param in zip(group["params"], live["params"], strict=True):
            if type(key) is not int:
                raise CheckpointError("invalid checkpoint optimizer parameter ID")
            params[key] = param

    entries = state["state"]
    if type(entries) is not dict or any(type(key) is not int or key not in params for key in entries):
        raise CheckpointError("invalid checkpoint optimizer state keys")
    if bool(entries) != (step > 0):
        raise CheckpointError("checkpoint optimizer state disagrees with global step")
    names = {param: name for name, param in model.named_parameters() if param.requires_grad}
    if set(params.values()) != names.keys() or len(params) != len(names):
        raise CheckpointError("checkpoint AdamW parameters disagree with the model")
    expert_steps: dict[str, set[int]] = {}
    for key, param in params.items():
        name = names[param]
        block, separator, expert_param = name.partition(".experts.")
        group = f"{block}.experts.{expert_param.split('.', 1)[0]}" if separator else None
        if key not in entries:
            if group is not None:
                expert_steps.setdefault(group, set()).add(0)
            elif step:
                raise CheckpointError(f"checkpoint AdamW missing state for {name}")
            continue
        entry = entries[key]
        _require_fields(entry, "AdamW state", {"step", "exp_avg", "exp_avg_sq"})
        count = entry["step"]
        if (
            type(count) is not Tensor
            or count.ndim != 0
            or count.dtype not in (torch.float32, torch.float64)
            or float(count) != int(count)
            or not 1 <= int(count) <= step
        ):
            raise CheckpointError("invalid checkpoint AdamW step")
        if group is not None:
            expert_steps.setdefault(group, set()).add(int(count))
        elif int(count) != step:
            raise CheckpointError(f"checkpoint AdamW step does not match the global step for {name}")
        for field in ("exp_avg", "exp_avg_sq"):
            value = entry[field]
            if type(value) is not Tensor or value.dtype != param.dtype or value.shape != param.shape:
                raise CheckpointError(f"invalid checkpoint AdamW {field}")
        if bool((entry["exp_avg_sq"] < 0).any()):
            raise CheckpointError("invalid checkpoint AdamW second moment")
    for group, counts in expert_steps.items():
        if len(counts) != 1:
            raise CheckpointError(f"checkpoint AdamW incomplete or inconsistent state for {group}")


def write_checkpoint(
    path: Path,
    model: LoopLM,
    optimizer: torch.optim.Optimizer,
    *,
    step: int,
    plan: dict,
    data_identity: dict,
    history: dict,
    train_rng: torch.Generator,
    validation_rng: torch.Generator,
    metrics: dict | None = None,
) -> None:
    """Write a checkpoint via an fsynced sibling temporary file and atomic replace."""
    state = {
        "version": CHECKPOINT_VERSION,
        "config": model.config.to_dict(),
        "plan": plan,
        "data": data_identity,
        "step": step,
        "history": history,
        "metrics": metrics,
        "runtime": _runtime(model),
        "model": dict(model.state_dict()),
        "optimizer": optimizer.state_dict(),
        "rng": _capture_rng(train_rng, validation_rng, next(model.parameters()).device),
    }
    _restricted(state, reading=False)
    _validate_envelope(state)
    _validate_optimizer(state["optimizer"], model, optimizer, step, plan, state["history"])
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as stream:
            pending = Path(stream.name)
            torch.save(state, stream, pickle_protocol=2)
            stream.flush()
            os.fsync(stream.fileno())
            stream.seek(0)
            _preflight(stream)
        os.replace(pending, path)
    except OSError as e:
        raise CheckpointError(f"cannot write checkpoint {path}: {e}") from e
    finally:
        if pending is not None:
            pending.unlink(missing_ok=True)


def restore_checkpoint(
    path: Path,
    model: LoopLM,
    optimizer: torch.optim.Optimizer,
    *,
    plan: dict,
    data_identity: dict,
    train_rng: torch.Generator,
    validation_rng: torch.Generator,
    validate_history: Callable[[int, dict], None] | None = None,
) -> tuple[int, dict]:
    """Resume the original plan within its pinned runtime and data identity."""
    state = read_checkpoint(path)
    if state["config"] != model.config.to_dict():
        raise CheckpointError("checkpoint model configuration mismatch")
    if state["plan"] != plan:
        raise CheckpointError("checkpoint training plan mismatch")
    if state["data"] != data_identity:
        raise CheckpointError("checkpoint data/manifest/tokenizer identity mismatch")
    if state["runtime"] != _runtime(model):
        raise CheckpointError("checkpoint runtime mismatch")
    step = state["step"]
    _validate_model(state["model"], model)
    _validate_optimizer(state["optimizer"], model, optimizer, step, plan, state["history"])
    if validate_history is not None:
        validate_history(step, state["history"])
    device = next(model.parameters()).device
    numpy_state = _validate_rng(state["rng"], device)
    model.load_state_dict(state["model"])
    optimizer.load_state_dict(state["optimizer"])
    _install_rng(state["rng"], numpy_state, train_rng, validation_rng, device)
    return step, state["history"]


def restore_model(path: Path, device: str = "cpu") -> LoopLM:
    """Load weights without touching the caller's RNG or restoring training state."""
    state = read_checkpoint(path)
    config = ModelConfig.from_dict(state["config"])
    with torch.random.fork_rng(devices=[]), torch.device("cpu"):
        model = LoopLM(config).to(dtype=_DTYPES[state["runtime"]["dtype"]])
    _validate_model(state["model"], model)
    model.load_state_dict(state["model"])
    return model.to(device).eval()
