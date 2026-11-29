import { describe, expect, it } from "vitest";
import { plain, speakable } from "./inline";

describe("inline 标记", () => {
  it("plain 去掉标记", () => {
    expect(plain("矩阵 `x` 与 **加粗** 和 [链接](https://a.b)")).toBe("矩阵 x 与 加粗 和 链接");
  });
  it("speakable 把简单公式转成可读文本", () => {
    expect(speakable("$(2, 4)$")).toBe("(2, 4)");
    expect(speakable("$2(wx - y)\\,x$")).toBe("2(wx - y) x");
  });
});
