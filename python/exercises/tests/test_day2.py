import math

import torch

from looplab.data import CORPUS_PATH

from .conftest import load

m = load("day2_bigram")
TEXT = CORPUS_PATH.read_text(encoding="utf-8")


def test_day2_tokenizer_round_trip():
    stoi, itos = m.build_vocab(TEXT)
    s = TEXT[:200]
    assert m.decode(m.encode(s, stoi), itos) == s
    assert len(itos) == len(set(TEXT))


def test_day2_batch_is_shifted_by_one():
    data = torch.arange(100)
    x, y = m.get_batch(data, 4, 10, torch.Generator().manual_seed(0))
    assert x.shape == y.shape == (4, 10)
    assert torch.equal(y[:, :-1], x[:, 1:])
    assert torch.equal(y, x + 1)


def test_day2_bigram_learns_below_uniform():
    stoi, itos = m.build_vocab(TEXT)
    data = torch.tensor(m.encode(TEXT, stoi))
    model = m.BigramLM(len(itos))
    opt = torch.optim.AdamW(model.parameters(), lr=0.1)
    g = torch.Generator().manual_seed(0)
    for _ in range(300):
        x, y = m.get_batch(data, 32, 32, g)
        _, loss = model(x, y)
        opt.zero_grad()
        loss.backward()
        opt.step()
    x, y = m.get_batch(data, 64, 32, g)
    _, loss = model(x, y)
    assert float(loss) < math.log(len(itos))
    out = model.generate(torch.tensor([[stoi["注"]]]), 20, torch.Generator().manual_seed(1))
    assert out.shape == (1, 21)
    assert set(m.decode(out[0].tolist(), itos)) <= set(itos)
