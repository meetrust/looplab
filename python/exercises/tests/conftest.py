"""练习测试的加载器：LOOPLAB_TARGET=exercises（默认，你的实现）或 solutions（参考答案）。"""

import importlib
import os

import pytest
import torch

TARGET = os.environ.get("LOOPLAB_TARGET", "exercises")


def load(name: str):
    return importlib.import_module(f"{TARGET}.{name}")


@pytest.fixture(autouse=True)
def _seed():
    torch.manual_seed(0)
