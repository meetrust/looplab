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
  "broadcast-silent": {
    name: "差一个大小为 1 的维度时，按位置逐个运算",
    why: "$(N, 1)$ 和 $(N,)$ 打印出来都是 N 个数，看起来是同一组数据。",
    counter: "$\\hat y$ 形状 $(4, 1)$、$y$ 形状 $(4,)$：右对齐后是 $(4, 1)$ 与 $(1, 4)$，$\\hat y - y$ 是 16 个差，MSE 不报错却算错了。",
    at: { lesson: "prep", stage: "shapes" },
  },
  "broadcast-left-align": {
    name: "一维张量会被当成列向量（从左对齐）",
    why: "数学里习惯把向量写成列，就以为 $(N,)$ 相当于 $(N, 1)$。",
    counter: "广播从最后一维对齐，维数不够在左边补 1：$(N,)$ 相当于 $(1, N)$，是一行而不是一列。",
    at: { lesson: "prep", stage: "shapes" },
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
  "balance-constant": {
    name: "负载均衡损失恒为 1，或越集中越小",
    why: "均匀路由时它恰好是 1，像一个归一化后的常数；也容易把它当成“路由有多确定”的指标。",
    counter: "它衡量的是不均匀：$E\\sum_e f_e\\bar p_e$ 在均匀时取最小值 1；$E=4$、全部路由到概率 0.7 的专家 1 时是 $4\\times 0.7=2.8$。",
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
  "sigmoid-derivative": {
    name: "σ 的导数是 σ(x) 或 1 − σ(x)",
    why: "两个因子都出现在最终结果里，推导到一半时容易只留下一个。",
    counter: "$x=0$ 时 $\\sigma=0.5$，导数是 $0.5\\times0.5=0.25$，不是 0.5；$x=2$ 时 $\\sigma\\approx0.88$，导数约 0.105。",
    at: { lesson: "prep", stage: "math" },
  },
  "central-diff": {
    name: "中心差分就是 (f(x+h) − f(x)) / h",
    why: "前向差分更像导数的定义，分母也容易写成 h 而不是 2h。",
    counter: "$f(x)=x^3$、$x=2$、$h=0.1$：前向差分 12.61，中心差分 12.01，真值 12；中心差分的误差是 $h^2$ 量级。",
    at: { lesson: "prep", stage: "implement" },
  },
  "lse-overflow": {
    name: "先算 exp 再处理大数也没问题",
    why: "数学上 $\\log\\sum_j e^{z_j}$ 怎么算都一样，数值上限却藏在浮点格式里。",
    counter: "`math.exp(1000)` 直接溢出；先减去最大值 $m$，最大的一项变成 $e^0=1$，再在 log 之外加回 $m$。",
    at: { lesson: "prep", stage: "implement" },
  },
  "zero-grad": {
    name: "backward() 会覆盖上一步的梯度",
    why: "很多手写实现是“算一次存一次”，直觉上新梯度应该替换旧梯度。",
    counter: "连续两次 `backward()` 不清零，`.grad` 是两次梯度之和；参数共享正是靠这种累加。",
    at: { lesson: "day1", stage: "code" },
  },
  "grad-average": {
    name: "多次 backward() 的梯度会自动取平均",
    why: "损失里常有 mean，就以为 `.grad` 也会替你做平均。",
    counter: "同一个梯度 12 连续累加 3 次，`.grad` 是 36；要平均得自己把损失除以 3（梯度累积正是这样做的）。",
    at: { lesson: "day1", stage: "code" },
  },
  "broadcast-grad-sum": {
    name: "偏置的梯度保留 batch 维，或沿 batch 取平均",
    why: "前向时偏置加到了每个样本上，反向时直觉是“每个样本一份梯度”。",
    counter: "偏置 $(H,)$ 被广播成 $(B,H)$，广播的反向是沿 batch 求和，梯度仍是 $(H,)$；损失里的平均已经体现在 $\\delta$ 中。",
    at: { lesson: "day1", stage: "shapes" },
  },
  "lr-diverge": {
    name: "学习率的上限只看 w 的梯度",
    why: "推导时只盯着一个参数，忘了 w 和 b 是同时更新的。",
    counter: "同时更新 w 和 b 时误差每步乘以 $1-2\\eta(x^2+1)$；只看 w 得到的上限是 $1/x^2$，$x=1$ 时把上限高估了一倍。",
    at: { lesson: "day1", stage: "lab" },
  },
  "backprop-order": {
    name: "反向传播可以先算参数的梯度",
    why: "我们最终要的是参数的梯度，于是想直接算它。",
    counter:
      "$\\partial L/\\partial w=\\partial L/\\partial e\\cdot\\partial e/\\partial\\hat y\\cdot\\partial\\hat y/\\partial u\\cdot x$：必须先有上游的 $\\partial L/\\partial e$ 才能一段段乘下去。",
    at: { lesson: "day1", stage: "math" },
  },
  "logits-are-probs": {
    name: "logits 就是概率",
    why: "logits 也是“每个类别一个数”，而且越大越可能。",
    counter: "logits $[2,-1,0.5]$ 有负数、和也不为 1；Softmax 之后才是概率。",
    at: { lesson: "day2", stage: "math" },
  },
  "ce-log-base": {
    name: "交叉熵和困惑度用以 2 或 10 为底的对数",
    why: "信息论常用比特（以 2 为底），计算器上的 log 键又是以 10 为底。",
    counter: "PyTorch 的 `cross_entropy` 用自然对数：$p=0.25$ 时损失 $\\ln4\\approx1.386$，困惑度 $e^{1.386}=4$。",
    at: { lesson: "day2", stage: "math" },
  },
  "ppl-unit": {
    name: "不同切分下的困惑度可以直接比较",
    why: "都叫“困惑度”，数字看起来是同一种量。",
    counter: "字符级损失 1.2 nats / 字符、平均每词 5 个字符时，每词困惑度是 $e^{6}\\approx403$，每字符困惑度只有 $e^{1.2}\\approx3.3$。",
    at: { lesson: "day2", stage: "math" },
  },
  temperature: {
    name: "温度越低分布越平",
    why: "“降温”听起来像“变平静、变平均”。",
    counter: "logits $[2,1,0]$：$\\tau=0.25$ 时最大概率 0.98，$\\tau=4$ 时约 0.42。温度越低越尖，$\\tau\\to0$ 趋向 one-hot。",
    at: { lesson: "day2", stage: "math" },
  },
  "temp-before-softmax": {
    name: "温度可以在 Softmax 之后再用",
    why: "温度看起来是对概率的后处理。",
    counter: "温度除的是 logits：$\\operatorname{softmax}(z/\\tau)$。把概率除以 τ 再重新归一化，得到的还是原来的分布。",
    at: { lesson: "day2", stage: "math" },
  },
  "logits-shape": {
    name: "语言模型只在最后一个位置输出 logits，或漏掉词表维",
    why: "生成时确实只取最后一个位置，而“分数”听起来像每个位置一个数。",
    counter: "训练时每个位置都预测下一个 token，并对 V 个候选各给一个分数：输入 $(B,N)$ 得到 $(B,N,V)$。",
    at: { lesson: "day2", stage: "shapes" },
  },
  "heads-multiply-params": {
    name: "多头注意力的参数量是单头的 h 倍",
    why: "“多个头”听起来像把注意力复制了 h 份。",
    counter: "$d$ 被拆成 $h$ 份而不是复制：$d=256$ 时不论 1 头还是 8 头，Q、K、V、O 都是 $4d^2=262{,}144$。",
    at: { lesson: "day3", stage: "math" },
  },
  "scale-var-std": {
    name: "把方差 $d_k$ 当成分数的标准差",
    why: "推导的结论是 $\\operatorname{Var}=d_k$，缩放却除以 $\\sqrt{d_k}$，两者容易混。",
    counter: "$d_k=64$ 时分数方差 64、标准差 8；除以 $\\sqrt{64}=8$ 后标准差回到 1。",
    at: { lesson: "day3", stage: "math" },
  },
  "prenorm-order": {
    name: "Pre-Norm 的子层直接读残差前的输入",
    why: "Post-Norm（原始 Transformer）先相加再归一化，两种写法容易混。",
    counter:
      "Pre-Norm：$h=x+\\operatorname{Attn}(\\operatorname{RMSNorm}(x))$，FFN 读的是加过注意力残差的 $h$；归一化只作用在子层的输入上。",
    at: { lesson: "day3", stage: "math" },
  },
  "fe-differentiable": {
    name: "负载统计 $f_e$ 也能把梯度传回 router",
    why: "它和 $\\bar p_e$ 写在同一个公式里，看起来同样是路由的函数。",
    counter: "$f_e$ 是 Top-K 选择的计数，logits 改变一点点不会让计数连续变化；可微的只有平均概率 $\\bar p_e$。",
    at: { lesson: "day4", stage: "math" },
  },
  "moe-params-vs-active": {
    name: "MoE 的参数和每 token 计算都按 E 增长",
    why: "稠密模型里两者成正比，习惯性地把这个比例套到 MoE 上。",
    counter: "参数 $3Edf+dE$ 随 $E$ 增长；每个 token 只过 $k$ 个专家，计算约为 $3kdf+dE$ 次乘加；router 的 $dE$ 两边都要算。",
    at: { lesson: "day4", stage: "intuition" },
  },
  "gate-bounds": {
    name: "β = 0 时状态被清零，β = 1 时跳过核心",
    why: "门控像一个开关，0 和 1 的含义容易记反。",
    counter:
      "$S_{r+1}=S_r+\\beta(\\hat S_{r+1}-S_r)$：$\\beta=0$ 时 $S_{r+1}=S_r$，当前实现仍执行候选 Core，$\\beta=1$ 时 $S_{r+1}=R_\\theta(S_r)$。",
    at: { lesson: "day5", stage: "math" },
  },
  "beta-per-token": {
    name: "β 是长度为 d 的逐维向量",
    why: "门控里有 $w_r\\in\\mathbb R^d$，容易以为输出也是 d 维。",
    counter: "$w_r^\\top\\operatorname{RMSNorm}(S_r)$ 是内积：每个 token 得到一个标量，形状 $(B,N,1)$，沿 d 广播。",
    at: { lesson: "day5", stage: "shapes" },
  },
  "gate-interp": {
    name: "门控更新把 β 乘在旧状态上，或丢掉残差",
    why: "插值有两种等价写法，系数容易放反；只看“β 乘候选”又会漏掉旧状态。",
    counter: "$S_{r+1}=(1-\\beta)S_r+\\beta\\hat S_{r+1}$：β 越大越相信本轮计算，$\\beta=1$ 时等于 $\\hat S_{r+1}$。",
    at: { lesson: "day5", stage: "math" },
  },
  "shared-grad-sum": {
    name: "共享参数的梯度取平均，或只算最后一次使用",
    why: "参数只有一份，直觉上梯度也应该只有一份。",
    counter: "$y=w^3x$：三次使用各贡献 $w^2x$，总梯度 $3w^2x$；取平均或只留最后一次都只得到 $w^2x$。",
    at: { lesson: "day5", stage: "math" },
  },
  "detach-loop": {
    name: "每轮之后 detach 隐状态只是省显存",
    why: "detach 不改变前向的数值，看起来没有副作用。",
    counter: "detach 之后梯度在这一轮停下，前面各轮对核心参数的贡献全部丢失，变成截断训练。",
    at: { lesson: "day5", stage: "math" },
  },
  "block-param-terms": {
    name: "Block 参数只数注意力和专家",
    why: "router 和 RMSNorm 增益相对很小，容易漏掉。",
    counter: "参考配置里 router $dE=1{,}024$、两处 RMSNorm $2d=512$；漏掉它们，总数就对不上 PyTorch 的 8,396,034。",
    at: { lesson: "day6", stage: "math" },
  },
  "loop-same-experts": {
    name: "共享核心每轮都选同样的专家",
    why: "权重是同一份，就以为路由结果也每轮一样。",
    counter:
      "路由概率 $\\operatorname{softmax}(W_r h)$ 里的 $h$ 是这一轮进入核心的状态：$W_r$ 共享，$h$ 每轮都在变，Top-k 选中的专家可以变；E = 8、k = 2 循环 3 轮最多用到 6 个。",
    at: { lesson: "day6", stage: "math" },
  },
  "loop-all-experts": {
    name: "循环几轮就会把所有专家都算一遍",
    why: "专家都在共享核心里，多跑几轮像是迟早轮到每一个。",
    counter: "每轮只算 k 个，T 轮最多 $\\min(Tk, E)$ 个：E = 8、k = 2、T = 3 最多 6 个，另外 2 个这次一次也没算。",
    at: { lesson: "day6", stage: "math" },
  },
  "ce-flatten": {
    name: "(B, N, V) 的 logits 可以原样传给 cross_entropy",
    why: "logits 和目标的前两维一一对应，看起来不用改形状。",
    counter: "`F.cross_entropy` 把第 1 维当作类别维：要先把 logits 展平成 $(B\\cdot N, V)$、目标展平成 $(B\\cdot N,)$。",
    at: { lesson: "day6", stage: "code" },
  },
  "initial-loss": {
    name: "初始损失多大都正常",
    why: "训练刚开始，损失大一些似乎理所当然。",
    counter: "随机初始化的 logits 接近均匀时损失约为 $\\log V$；$V=4096$ 时约 8.32。明显更高说明 logits 一开始就又尖又错。",
    at: { lesson: "day6", stage: "code" },
  },
  "param-dedupe": {
    name: "共享权重的计数怎么数都一样",
    why: "Embedding 和 LM Head 是两个模块，各自都“有”这个权重。",
    counter: "`model.parameters()` 按对象去重，共享权重只出现一次；逐个模块收集再相加会多算 $Vd$。",
    at: { lesson: "day6", stage: "code" },
  },
  "budget-axes": {
    name: "同参数量就是公平比较",
    why: "参数量是最常报告的模型规模。",
    counter: "同参数量只回答“存储成本相同时谁更好”；循环模型执行更多次，训练计算并不相同。",
    at: { lesson: "day7", stage: "intuition" },
  },
  "synthetic-data": {
    name: "合成演示数据可以当初步结果",
    why: "它和真实结果用同一个界面展示，看起来一样。",
    counter: "合成数据只用来演示界面；报告里只能出现真实运行的结果，并写明规模。",
    at: { lesson: "day7", stage: "lab" },
  },
  "match-error-ref": {
    name: "匹配误差用哪一组当分母都行",
    why: "两个数谁当分母，看起来只是写法不同。",
    counter:
      "以 D 为参照：$\\varepsilon=(x-x_{\\text{ref}})/x_{\\text{ref}}$。参照 8,000,000、本组 8,400,000 时误差是 +5%，换成本组当分母只有 4.76%。",
    at: { lesson: "day7", stage: "math" },
  },
  "sample-std": {
    name: "种子间的标准差除以 S",
    why: "求平均时除以 S，求方差时也顺手除以 S。",
    counter: "样本标准差除以 $S-1$：0.18、0.22、0.20 三个种子，除以 $S-1$ 得 0.02，除以 $S$ 只有 0.0163。",
    at: { lesson: "day7", stage: "math" },
  },
  "se-linear": {
    name: "种子数翻倍，均值的误差就减半",
    why: "直觉上数据多一倍、误差少一半，按线性去估算。",
    counter: "均值的标准误是 $\\sigma/\\sqrt S$：4 个种子到 8 个只降到 $1/\\sqrt 2 \\approx 0.71$；要减半得到 16 个。",
    at: { lesson: "day7", stage: "math" },
  },
  "std-shrinks": {
    name: "种子越多，种子间的标准差越小",
    why: "把“均值更准”和“波动更小”混为一谈。",
    counter: "σ 衡量单个种子之间的波动，是训练过程本身的性质，多跑种子只会把它估得更准；变小的是均值的标准误 $\\sigma/\\sqrt S$。",
    at: { lesson: "day7", stage: "math" },
  },
  overclaim: {
    name: "均值差一点就能说谁更好",
    why: "表格里的数字有高有低，排名看起来很明确。",
    counter: "A 0.20 ± 0.04 与 D 0.22 ± 0.03：差异小于种子间的波动，只能说没有观察到可分辨的差异。",
    at: { lesson: "day7", stage: "math" },
  },
  "verify-first": {
    name: "先跑消融，结果奇怪了再查实现",
    why: "实验最花时间，人总想先看到结果。",
    counter: "实现错误会伪装成架构差异：先让因果性、稀疏 = 全专家参考、共享梯度等测试通过，再跑对比。",
    at: { lesson: "day7", stage: "verify" },
  },
  "log-rule": {
    name: "对数可以随意拆开加法",
    why: "log 把乘法变成加法，于是容易反过来以为它也能把加法拆开。",
    counter: "$\\log(ab)=\\log a+\\log b$，但 $\\log(1+1)=\\log 2\\approx0.69$，而 $\\log 1+\\log 1=0$。",
    at: { lesson: "prep", stage: "math" },
  },
  "linear-bias": {
    name: "nn.Linear 只有一个权重矩阵",
    why: "公式里常写 $y=Wx$，偏置被省略了。",
    counter: "`nn.Linear(4, 3)` 默认带 bias：权重 $3\\times4=12$，偏置 3，共 15 个参数。",
    at: { lesson: "day1", stage: "code" },
  },
  "gate-compounds": {
    name: "门控只在最后作用一次",
    why: "看到 β 很容易想成：先照常迭代 T 轮，最后再和 $S_0$ 插值一次。",
    counter:
      "β 每一轮都起作用：$R(s)=2s$、$\\beta=0.5$ 时每轮放大倍数是 $1+0.5\\times(2-1)=1.5$，3 轮后是 $1.5^3=3.375$，而不是 $1+0.5\\times(2^3-1)=4.5$。",
    at: { lesson: "day5", stage: "math" },
  },
  "gate-not-halting": {
    name: "β 接近 0 时核心就不再计算",
    why: "β 很小时状态几乎不变，看起来像“停下来了”。",
    counter: "门控只改变更新幅度：β 再小，T 轮的核心计算也照常执行，计算量与 β 无关；动态停止是另一种机制。",
    at: { lesson: "day5", stage: "math" },
  },
} satisfies Record<string, Misconception>;

export type MisconceptionId = keyof typeof MISCONCEPTIONS;

export const misconception = (id: MisconceptionId): Misconception => MISCONCEPTIONS[id];
