import torch

from looplab.attention import CausalSelfAttention
from looplab.config import TINY
from looplab.functional import causal_attention, causal_mask, stable_softmax
from looplab.model import LoopLM


def test_masked_weights_are_exactly_zero_and_rows_sum_to_one():
    q, k, v = torch.randn(3, 6, 4), torch.randn(3, 6, 4), torch.randn(3, 6, 4)
    _, w = causal_attention(q, k, v)
    assert torch.all(w.triu(diagonal=1) == 0)
    torch.testing.assert_close(w.sum(-1), torch.ones(3, 6))
    assert causal_mask(3)[0, 2] == float("-inf")


def test_stable_softmax_extreme_inputs_are_finite():
    p = stable_softmax(torch.tensor([1000.0, 999.0, -1000.0]))
    assert torch.isfinite(p).all()
    torch.testing.assert_close(p, torch.softmax(torch.tensor([1000.0, 999.0, -1000.0]), -1))


def test_mha_shape_and_causality():
    attn = CausalSelfAttention(16, 4)
    x = torch.randn(2, 7, 16)
    y = attn(x)
    assert y.shape == x.shape
    x2 = x.clone()
    x2[:, 5:] = torch.randn(2, 2, 16)
    y2 = attn(x2)
    torch.testing.assert_close(y[:, :5], y2[:, :5])
    assert not torch.allclose(y[:, 5:], y2[:, 5:])


def test_full_model_future_tokens_do_not_change_past_logits():
    for c in [TINY, TINY.with_(ffn="dense"), TINY.with_(T=3)]:
        m = LoopLM(c).eval()
        idx = torch.randint(0, c.vocab, (2, 12))
        idx2 = idx.clone()
        idx2[:, 8:] = (idx2[:, 8:] + 7) % c.vocab
        a, b = m(idx).logits, m(idx2).logits
        torch.testing.assert_close(a[:, :8], b[:, :8])
        assert not torch.allclose(a[:, 8:], b[:, 8:])
