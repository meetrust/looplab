import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    // 课程页直接导入 python/ 下的源文件与 fixtures/（展示的代码即被测试的代码）
    fs: { allow: [fileURLToPath(new URL("../..", import.meta.url))] },
  },
  plugins: [tailwindcss(), tanstackStart(), viteReact()],
});
