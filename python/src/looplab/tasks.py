"""确定性合成推理任务：用于消融与“未见长度”泛化评估。

每个任务给出 (prompt, answer)，序列为 prompt + answer + EOS，只在 answer 与 EOS 位置计算损失。
- parens：括号串是否平衡，答案 Y / N。难度参数 = 串长。
- vartrack：变量链追踪，如 "a=7;b=a;c=b;c?" → "7"，含干扰赋值。难度参数 = 跳数。
- add：两数相加，如 "37+48=" → "85"。难度参数 = 位数。
"""

from __future__ import annotations

import random
import string
from collections.abc import Callable
from dataclasses import dataclass

Example = tuple[str, str]


def _dyck(rng: random.Random, pairs: int) -> str:
    """均匀随机的平衡括号串（随机插入法，足够教学用）。"""
    s: list[str] = []
    for _ in range(pairs):
        i = rng.randint(0, len(s))
        j = rng.randint(i, len(s))
        s = [*s[:i], "(", *s[i:j], ")", *s[j:]]
    return "".join(s)


def balanced(s: str) -> bool:
    depth = 0
    for ch in s:
        depth += 1 if ch == "(" else -1
        if depth < 0:
            return False
    return depth == 0


def parens(rng: random.Random, length: int) -> Example:
    if length % 2:
        length += 1
    if rng.random() < 0.5:
        s = _dyck(rng, length // 2)
    else:
        s = list(_dyck(rng, length // 2))
        i = rng.randrange(len(s))
        s[i] = ")" if s[i] == "(" else "("  # 翻转一个字符，括号数不再相等
        s = "".join(s)
    return s + "?", "Y" if balanced(s) else "N"


def vartrack(rng: random.Random, hops: int) -> Example:
    names = rng.sample(string.ascii_lowercase, hops + 2)
    value = str(rng.randrange(10))
    chain = [f"{names[0]}={value}"] + [f"{names[i + 1]}={names[i]}" for i in range(hops)]
    distract_val = str(rng.randrange(10))
    distract = [f"{names[-1]}={distract_val}"]
    stmts = chain[:]
    stmts.insert(rng.randint(0, len(stmts)), distract[0])  # 干扰赋值不影响链条顺序
    return ";".join(stmts) + f";{names[hops]}?", value


def add(rng: random.Random, digits: int) -> Example:
    a = rng.randrange(10 ** (digits - 1) if digits > 1 else 0, 10**digits)
    b = rng.randrange(10 ** (digits - 1) if digits > 1 else 0, 10**digits)
    return f"{a}+{b}=", str(a + b)


@dataclass(frozen=True)
class TaskSpec:
    name: str
    make: Callable[[random.Random, int], Example]
    train_levels: tuple[int, ...]
    eval_levels: tuple[int, ...]
    level_name: str


TASKS: dict[str, TaskSpec] = {
    "parens": TaskSpec("parens", parens, (4, 6, 8, 10, 12), (8, 12, 16, 20, 24), "串长"),
    "vartrack": TaskSpec("vartrack", vartrack, (1, 2, 3, 4), (2, 4, 5, 6, 8), "跳数"),
    "add": TaskSpec("add", add, (1, 2, 3), (2, 3, 4), "位数"),
}
