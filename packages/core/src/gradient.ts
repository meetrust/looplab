/**
 * 单样本线性回归的计算图：u = w·x，ŷ = u + b，e = ŷ − y，L = e²（单样本 MSE）。
 * 反向传播按链式法则逐节点给出梯度，并用中心差分核对。
 */

export interface GradInput {
  w: number;
  b: number;
  x: number;
  y: number;
  lr: number;
}

export interface GradTrace {
  u: number;
  yHat: number;
  e: number;
  loss: number;
  dL_de: number;
  dL_dyHat: number;
  dL_du: number;
  dL_dw: number;
  dL_db: number;
  numeric: { dw: number; db: number };
  next: { w: number; b: number; loss: number };
}

export function forwardLoss(w: number, b: number, x: number, y: number): number {
  const e = w * x + b - y;
  return e * e;
}

export function gradientStep({ w, b, x, y, lr }: GradInput, h = 1e-6): GradTrace {
  for (const [k, v] of Object.entries({ w, b, x, y, lr })) {
    if (!Number.isFinite(v)) throw new RangeError(`${k} 必须是有限数。`);
  }
  if (lr < 0) throw new RangeError("学习率 η 不能为负。");
  const u = w * x;
  const yHat = u + b;
  const e = yHat - y;
  const loss = e * e;
  const dL_de = 2 * e;
  const dL_dyHat = dL_de; // ∂e/∂ŷ = 1
  const dL_du = dL_dyHat; // ∂ŷ/∂u = 1
  const dL_dw = dL_du * x; // ∂u/∂w = x
  const dL_db = dL_dyHat; // ∂ŷ/∂b = 1
  const numeric = {
    dw: (forwardLoss(w + h, b, x, y) - forwardLoss(w - h, b, x, y)) / (2 * h),
    db: (forwardLoss(w, b + h, x, y) - forwardLoss(w, b - h, x, y)) / (2 * h),
  };
  const nw = w - lr * dL_dw;
  const nb = b - lr * dL_db;
  return { u, yHat, e, loss, dL_de, dL_dyHat, dL_du, dL_dw, dL_db, numeric, next: { w: nw, b: nb, loss: forwardLoss(nw, nb, x, y) } };
}

/** 连续多步梯度下降的损失轨迹（用于观察学习率过大时的发散）。 */
export function descend(input: GradInput, steps: number): { w: number; b: number; loss: number }[] {
  const out = [{ w: input.w, b: input.b, loss: forwardLoss(input.w, input.b, input.x, input.y) }];
  let { w, b } = input;
  for (let i = 0; i < steps; i++) {
    const t = gradientStep({ ...input, w, b });
    w = t.next.w;
    b = t.next.b;
    out.push({ w, b, loss: t.next.loss });
  }
  return out;
}

/**
 * 连续调用 backward() calls 次、中间不更新参数时，每次调用之后 w.grad 的值。
 * PyTorch 把每次算出的梯度加进 .grad；每次调用前 zero_grad() 时，.grad 只剩最后一次的梯度。
 */
export function gradAfterBackwards(input: Omit<GradInput, "lr">, calls: number, zeroGrad: boolean): number[] {
  if (!Number.isInteger(calls) || calls < 1) throw new RangeError("backward 的调用次数必须是正整数。");
  const g = gradientStep({ ...input, lr: 0 }).dL_dw;
  const out: number[] = [];
  let acc = 0;
  for (let i = 0; i < calls; i++) {
    acc = (zeroGrad ? 0 : acc) + g;
    out.push(acc);
  }
  return out;
}
