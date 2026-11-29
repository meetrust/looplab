import torch

from looplab.functional import causal_attention as reference_attention

from .conftest import load

m = load("day3_attention")


def test_day3_causal_attention_matches_reference():
    q, k, v = torch.randn(2, 5, 4), torch.randn(2, 5, 4), torch.randn(2, 5, 3)
    out, w = m.causal_attention(q, k, v)
    ref_out, ref_w = reference_attention(q, k, v)
    torch.testing.assert_close(out, ref_out)
    torch.testing.assert_close(w, ref_w)
    assert torch.all(w.triu(1) == 0)


def test_day3_mha_shape_params_and_causality():
    attn = m.MultiHeadAttention(16, 4)
    assert sum(p.numel() for p in attn.parameters()) == 4 * 16 * 16
    x = torch.randn(2, 7, 16)
    y = attn(x)
    assert y.shape == x.shape
    x2 = x.clone()
    x2[:, 4:] = torch.randn(2, 3, 16)
    torch.testing.assert_close(attn(x2)[:, :4], y[:, :4])


def test_day3_block_is_causal_and_residual():
    blk = m.Block(16, 2, 32)
    x = torch.randn(1, 6, 16)
    x2 = x.clone()
    x2[:, 5] = 10.0
    torch.testing.assert_close(blk(x)[:, :5], blk(x2)[:, :5])
    assert sum(p.numel() for p in blk.parameters()) == 4 * 16 * 16 + 3 * 16 * 32 + 2 * 16
