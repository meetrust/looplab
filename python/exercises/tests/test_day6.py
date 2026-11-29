import torch

from looplab.config import TINY
from looplab.data import TaskData
from looplab.model import LoopLM

from .conftest import load

m = load("day6_model")
C = TINY.with_(context=48)


def test_day6_train_step_reduces_loss():
    model = LoopLM(C)
    opt = torch.optim.AdamW(model.parameters(), lr=3e-3)
    data = TaskData("vartrack", C.context)
    g = torch.Generator().manual_seed(0)
    x, y = data.batch("train", 16, g)
    losses = [m.train_step(model, opt, x, y) for _ in range(30)]
    assert losses[-1] < losses[0]


def test_day6_checkpoint_round_trip(tmp_path):
    model = LoopLM(C).eval()
    opt = torch.optim.AdamW(model.parameters())
    m.save(model, opt, 7, tmp_path / "c.pt")
    loaded, ck = m.load(tmp_path / "c.pt")
    loaded.eval()
    x = torch.randint(0, C.vocab, (2, 10))
    torch.testing.assert_close(loaded(x).logits, model(x).logits)
    assert ck["step"] == 7
    assert loaded.num_parameters() == model.num_parameters()


def test_day6_generate_shapes_and_topk():
    model = LoopLM(C).eval()
    out = m.generate(model, torch.zeros(1, 3, dtype=torch.long), 5, top_k=1, g=torch.Generator().manual_seed(0))
    assert out.shape == (1, 8)
    greedy = model(out[:, :3]).logits[:, -1].argmax(-1)
    assert out[0, 3] == greedy[0]  # top_k = 1 等价于贪心
