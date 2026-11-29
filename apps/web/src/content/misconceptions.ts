import type { Stage } from "./types";

/**
 * 误区目录：每个错误选项、错误数值或错误形状都指向这里的一条。
 * name 是误区本身（错误的想法），why 说明它为什么诱人，counter 给一个能当场推翻它的反例，
 * at 指向讲清这一点的课程小节。
 */
export interface Misconception {
  name: string;
  why: string;
  counter: string;
  at: { lesson: string; stage: Stage };
}

export const MISCONCEPTIONS = {
  "matmul-shape": {
    name: "矩阵乘法的形状靠猜",
    why: "两个形状写在一起很像，容易把内维和外维看混。",
    counter: "$(2,3)$ 乘 $(3,4)$：内维 3 相消，结果取外维 $(2,4)$。",
    at: { lesson: "prep", stage: "math" },
  },
  "broadcast-rule": {
    name: "形状不同就不能逐元素运算",
    why: "直觉上逐元素运算要求两边一样大，而广播规则藏在库的实现里。",
    counter: "$(4,1)+(3,)$：从最后一维对齐，1 扩展成对方的大小，结果 $(4,3)$。",
    at: { lesson: "day1", stage: "shapes" },
  },
  "softmax-normalize": {
    name: "Softmax 只是取指数",
    why: "公式的分子最显眼，分母的归一化容易被忽略。",
    counter: "logits $[1,1,1]$ 的指数是 $[e,e,e]$，归一化后才是 $[1/3,1/3,1/3]$。",
    at: { lesson: "day2", stage: "math" },
  },
  "softmax-argmax": {
    name: "Softmax 等于取最大值",
    why: "名字里有 max，而且温度很低时它确实接近 one-hot。",
    counter: "$[2,1,0]$ 在 $\\tau=1$ 时最大概率只有 0.67，其余两项也不为 0。",
    at: { lesson: "day2", stage: "math" },
  },
  "softmax-shift": {
    name: "Softmax 还取决于 logits 的绝对大小",
    why: "logits 的数值看起来有意义，容易以为整体平移会改变结果。",
    counter: "$[1,1,1]$ 与 $[5,5,5]$ 的 Softmax 都是均匀分布：只有差值起作用。",
    at: { lesson: "day2", stage: "math" },
  },
  "chain-rule-missing": {
    name: "求导时漏乘内层导数",
    why: "外层的幂函数求导很熟，括号里的 $w$ 就被当成了常数。",
    counter: "$L=(wx-y)^2$：外层得 $2(wx-y)$，再乘内层 $\\partial(wx-y)/\\partial w = x$。",
    at: { lesson: "day1", stage: "math" },
  },
  "power-rule": {
    name: "平方求导丢了系数 2",
    why: "注意力都放在链式法则上，幂函数本身的系数被漏掉。",
    counter: "$\\frac{d}{de}e^2 = 2e$；$e=0.5$ 时斜率是 1，不是 0.5。",
    at: { lesson: "day1", stage: "math" },
  },
  "gradient-sign": {
    name: "参数沿梯度方向更新",
    why: "“梯度”听起来就是要走的方向，而梯度下降走的是它的反方向。",
    counter: "$\\partial L/\\partial w > 0$ 时，$w \\leftarrow w-\\eta\\,\\partial L/\\partial w$ 会让 $w$ 变小。",
    at: { lesson: "day1", stage: "math" },
  },
  "chain-rule-prob": {
    name: "联合概率分解需要独立性",
    why: "乘积形式让人联想到“独立事件概率相乘”。",
    counter: "$p(a,b)=p(a)\\,p(b\\mid a)$ 对任何分布都成立；独立时才化成 $p(a)\\,p(b)$。",
    at: { lesson: "day2", stage: "math" },
  },
  "markov-vs-chain": {
    name: "语言模型的分解本身就是马尔可夫假设",
    why: "Bigram 是第一个见到的语言模型，它的近似被当成了定义。",
    counter: "完整分解里每一项条件在全部前文 $x_{<t}$ 上；Bigram 才截断成只看 $x_{t-1}$。",
    at: { lesson: "day2", stage: "intuition" },
  },
  "ce-uniform": {
    name: "交叉熵的数值范围靠猜",
    why: "交叉熵和准确率、概率混在一起，容易以为它在 0 到 1 之间。",
    counter: "均匀猜 $V=64$ 个字符时 $-\\log(1/64)\\approx4.16$，远大于 1。",
    at: { lesson: "day2", stage: "math" },
  },
  "causal-mask": {
    name: "因果掩码下第一个位置也会平均分配注意力",
    why: "习惯了没有掩码的注意力，忘了第 0 个位置只能看见自己。",
    counter: "长度 4 的序列，第 0 行只有一个未遮罩位置，Softmax 后必为 $[1,0,0,0]$。",
    at: { lesson: "day3", stage: "math" },
  },
  "mask-after-softmax": {
    name: "掩码可以在 Softmax 之后再加",
    why: "掩码和 Softmax 看起来是两个独立步骤，顺序似乎无关紧要。",
    counter: "一行权重 $[0.6, 0.4]$ 被填成 $[0.6, -\\infty]$，乘 $V$ 后得到 $-\\infty$ 或 NaN；填 0 则这一行不再和为 1。",
    at: { lesson: "day3", stage: "math" },
  },
  "softmax-dim": {
    name: "Softmax 沿哪一维都一样",
    why: "分数矩阵是方阵，两个维度长度相同，看不出区别。",
    counter: "沿 dim=-2 归一化时，每个查询的权重不再和为 1，未来位置也会影响过去。",
    at: { lesson: "day3", stage: "math" },
  },
  "transpose-heads": {
    name: "拆成多头后不需要转置",
    why: "reshape 之后形状里已经有了头维，看起来可以直接相乘。",
    counter: "$(B,N,h,d_h)$ 直接乘转置得到 $(B,N,h,h)$：在头之间做注意力，而不是在位置之间。",
    at: { lesson: "day3", stage: "shapes" },
  },
  "scores-vs-output": {
    name: "注意力分数与注意力输出混为一谈",
    why: "两者都叫“注意力”，而且都带 $(B,h,N,\\cdot)$ 的前缀。",
    counter: "分数 $QK^\\top$ 的最后一维是键的位置数 $N$；输出 $AV$ 的最后一维才是 $d_h$。",
    at: { lesson: "day3", stage: "shapes" },
  },
  "topk-renorm": {
    name: "Top-K 之后的权重就是原概率",
    why: "选专家时用的是概率，于是直接拿它当组合权重。",
    counter: "$p=[0.1,0.5,0.3,0.1]$ 取 Top-2 后两项之和是 0.8，重新归一化得 $[0.625, 0.375]$。",
    at: { lesson: "day4", stage: "math" },
  },
  "moe-dispatch-count": {
    name: "MoE 的专家调用次数等于专家数或 token 数",
    why: "专家数 E、token 数 N 和 k 同时出现，容易只取其中一个。",
    counter: "$N=5$、$k=2$：一共 $N\\cdot k=10$ 个 (token, 专家) 对；全专家实现才是 $N\\cdot E$。",
    at: { lesson: "day4", stage: "math" },
  },
  "balance-norm-n": {
    name: "负载统计 f 按 token 数 N 归一化",
    why: "“每个专家分到多少 token”最自然的分母是 N。",
    counter: "Top-2 时一共有 $N\\cdot k$ 个分发槽位；按 N 归一化，均匀路由的损失会变成 k 而不是 1。",
    at: { lesson: "day4", stage: "math" },
  },
  "balance-loss": {
    name: "负载均衡损失的各项可以随意省略",
    why: "公式里的 E、f 与 $\\bar p$ 看起来只是缩放，省掉似乎只差一个常数。",
    counter: "$L=E\\sum_e f_e\\bar p_e$：均匀路由时 $f_e=\\bar p_e=1/E$，结果恰为 1；少乘 E 就变成 $1/E$。",
    at: { lesson: "day4", stage: "math" },
  },
  "loop-params-times-t": {
    name: "共享模块的参数按使用次数计",
    why: "前向时它确实被调用了多次，看上去像多个层。",
    counter: "同一个 `nn.Linear(4, 4)` 放进 ModuleList 三次，参数仍只有 16 个；梯度三次累加到同一个 `.grad`。",
    at: { lesson: "day5", stage: "math" },
  },
  "gates-per-round": {
    name: "门控和核心一样共享",
    why: "核心共享参数，于是以为每轮的门控也是同一组。",
    counter: "本课程的门控每轮一组：T = 4 时有 4 组门控参数，核心只有 1 份。",
    at: { lesson: "day5", stage: "math" },
  },
  "depth-ignores-t": {
    name: "有效深度只看独立 Block 的个数",
    why: "参数量只按独立 Block 计，于是深度也按它算。",
    counter: "Prelude 1、Core 2、Coda 1、T = 2：独立 Block 4 个，有效深度 $1+2\\times2+1=6$。",
    at: { lesson: "day5", stage: "math" },
  },
  "param-registration": {
    name: "局部变量里的层不算参数，或会被重复注册",
    why: "PyTorch 的参数注册是隐式的，看不出哪些对象被登记。",
    counter: "只有赋给 `self` 的模块（或放进 ModuleList 的模块）会被注册；同一对象出现多次只登记一次。",
    at: { lesson: "day5", stage: "code" },
  },
  "tied-embedding": {
    name: "LM Head 只有一个向量或一个维度那么大",
    why: "它“只是最后一层”，容易低估成 d 或 V 个参数。",
    counter: "LM Head 是 $d\\to V$ 的线性层，参数 $V\\times d=4096\\times256=1{,}048{,}576$。",
    at: { lesson: "day6", stage: "math" },
  },
  "compute-vs-params": {
    name: "参数量相同，计算量就相同",
    why: "平时比较模型大小只看参数量，它和计算量通常同涨同跌。",
    counter: "同参数量下，循环模型把核心执行 T 次，MoE 每 token 只激活 k 个专家，二者的计算量方向相反。",
    at: { lesson: "day7", stage: "intuition" },
  },
} satisfies Record<string, Misconception>;

export type MisconceptionId = keyof typeof MISCONCEPTIONS;

export const misconception = (id: MisconceptionId): Misconception => MISCONCEPTIONS[id];
