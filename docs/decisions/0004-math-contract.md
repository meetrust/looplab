# 0004 · 数学与代码准确性契约

- 状态：采纳（2026-11-29）

正文、可视化、Python 代码与 TypeScript 数值引擎共享同一组定义；`fixtures/*.json` 由 PyTorch（float64）生成，Vitest 与 pytest 两侧核对（误差 < 1e−9）。

| 主题 | 本项目定义 | 备注 |
|---|---|---|
| 符号 | B batch、N 序列长度、d 隐藏维度、E 专家数、k 激活数、T 轮数、V 词表 | 全站统一 |
| 向量写法 | 公式以列向量为主（$Wh$）；代码为行向量批量（`x @ W.T`），`nn.Linear.weight` 形状 (out, in) | 注意力实验室使用 $Q = XW_Q$，$W_Q$ 形状 $(d, d_k)$ |
| Softmax | 先减最大值；沿最后一维 | 极端输入有限值有测试 |
| 因果掩码 | 加在 Softmax 之前，用 `-inf`；被遮罩权重严格为 0 | 修改未来 token 不影响过去 logits 有测试 |
| RoPE | RoFormer 原式：相邻两维成对旋转，$\theta_i = 10000^{-2i/d_h}$；只作用于 Q、K | 与 rotate_half 实现数值不同 |
| RMSNorm | $x/\sqrt{\operatorname{mean}(x^2)+\varepsilon}\odot g$，$\varepsilon = 10^{-6}$，增益长度 d | |
| 专家 | $W_d[\operatorname{SiLU}(W_gh)\odot W_uh]$，无 bias，3df 参数 | 稠密 FFN 同结构 |
| 路由 | $p=\operatorname{softmax}(W_rh)$，TopK 按概率降序（平局取编号小者），默认 Top-2 renorm | raw 模式 $g_e = p_e$ |
| Top-1 | renorm 时 $g\equiv1$，LM 损失对 router 无梯度；可训练 Top-1 用 raw | float64 下残差约 1e−16，有测试 |
| 稀疏分发 | 按专家 `index_select` / `index_add_`，只计算被选中的 (token, 专家) | 全专家实现只作等价性测试的参考 |
| 负载均衡 | $f_e$ = 分配槽位数 / (N·k)，$\bar p_e$ = 平均概率，$L = E\sum f_e\bar p_e$；均匀时为 1 | 每次 MoE 执行（层 × 轮）分别计算后取平均，系数 0.01 |
| 循环门控 | $\beta_r=\sigma(w_r^\top\operatorname{RMSNorm}_r(S_r)+b_r)$，形状 (B, N, 1)；$S_{r+1}=S_r+\beta_r(\hat S_{r+1}-S_r)$ | 每轮独立参数 2d + 1；固定门控 β 无参数 |
| 梯度 | 不 detach 隐状态；共享参数梯度 = 各轮贡献之和 | 与展开拷贝对比有测试 |
| 参数计数 | $P_{block}=4d^2+3Edf+dE+2d$；$P=Vd+4P_{block}+T(2d+1)+d=8{,}396{,}034$ | TS 公式 = Python 公式 = `num_parameters()` |
| 有效深度 | $L_{eff}=P+C\cdot T+D=6$ | |
| FLOPs | 只计矩阵乘法：fwd ≈ $L_{eff}[8d^2+2dE+6kdf+2d(N+1)]+2Vd$，train ≈ 3 × fwd | 估算，不是实测 |
