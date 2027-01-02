# VSCode Luogu (洛谷)

仿照 `vscode-pta` 打造的轻量、零运行时依赖的洛谷（`www.luogu.com.cn`）VS Code 刷题扩展。

## 核心特点

- **单面板原地跳转（告别标签页爆炸）**：全局仅维护一个 `WorkspaceWebview` 工作区面板，在**题库列表 → 题单广场 → 题单详情 → 题目详情 → 题解**之间全部原地切换，内置 `← 返回` 历史栈；评测结果同样复用单个 `SubmissionWebview` 面板。
- **全键盘操作（`Alt+L` 和弦前缀）**：与 `vscode-pta` 的 `Alt+P` 对称，避开 `Ctrl+Alt+G` 快捷键冲突。
- **适配洛谷新版 API 与评测机**：支持 `x-lentille-request: content-only` JSON 及 `<script id="lentille-context">` HTML 兜底解析；提交使用 `POST /v4.api/judge/submit/{pid}`（`opt2: boolean`），并带渐进式记录轮询。
- **安全的浏览器自动登录**：拉起独立隔离的 Chrome/Edge 临时窗口完成登录（支持账密、验证码、扫码），自动校验并保存 `_uid` / `__client_id` 至 VS Code `SecretStorage`；失败时支持手动粘贴 Cookie 兜底。
- **本地样例测试与自定义缺省源**：支持 C / C++ / Python 本地样例对比测试，内置 C/C++ 缺省源采用 **Allman 大括号风格**，并支持占位符与 `$0` 光标定位。

## 常用快捷键（`Alt+L`）

| 快捷键 | 功能 |
| :--- | :--- |
| `Alt+L L` | 打开洛谷快捷菜单 |
| `Alt+L B` | 浏览题库（筛选 / 搜索 / 分页） |
| `Alt+L D` | 浏览题单广场 |
| `Alt+L P` | 输入题号或链接打开题目 / 题单 |
| `Alt+L S` | 在当前题库页/题单内快速切换题目 |
| `Alt+L [` / `Alt+L ]` | 上一题 / 下一题 |
| `Alt+L Backspace` | 面板内返回上一页 |
| `Alt+L C` | 开始做题（创建/打开代码并定位 `$0`） |
| `Alt+L T` | 本地测试样例 |
| `Alt+L Enter` | 提交当前代码 |
| `Alt+L R` | 查看/刷新最近一次评测 |
| `Alt+L X` | 查看当前题目题解 |
| `Alt+L H` | 随机跳题 |
| `Alt+L W` | 在网页中打开当前页面 |

## C++ 默认模板（Allman 风格）

```cpp
// @luogu pid=P1001
// P1001 A+B Problem

#include <iostream>
using namespace std;

int main()
{
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    
    return 0;
}
```

## 开发与打包

```bash
npm test
npm run package
```
