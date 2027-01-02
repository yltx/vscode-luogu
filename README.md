# VSCode Luogu (洛谷) — 单面板重构版

基于 [`yltx/vscode-luogu`](https://github.com/yltx/vscode-luogu) 思路、仿照 [`vscode-pta`](https://github.com/Lindane-owo/vscode-pta) 架构重写的**轻量、零运行时依赖**洛谷 VS Code 扩展。

## 与原版 `yltx/vscode-luogu` 的主要区别

| 维度 | 原版 `yltx/vscode-luogu` (v4.20.0) | 本重构版 (`Lindane-owo/vscode-luogu` v0.1.5) |
| :--- | :--- | :--- |
| **页面与标签页管理** | 13 处 `createWebviewPanel` 均新建标签页，点题库/题单/题目/评测会不断开新页甚至分屏 | **全局真正单面板**：题库、题单广场、题单详情、题目详情、题解、评测结果全部在**同一个半页**内原地切换，内置 `← 返回` 历史栈与顶部导航栏 |
| **加载与错误态** | 加载或请求失败时易出现整页黑屏空白 | 面板内即时显示加载动画；接口带 15s / 30s 超时控制，失败时原地提示错误并提供「重试」「返回」按钮 |
| **快捷键体系** | `Ctrl+Alt+G` 前缀（易与其它插件冲突，且浏览题库无默认快捷键） | 全键盘 **`Alt+L`** 两段式和弦快捷键（15 项常用操作全覆盖，含返回、上下题、切换题目、本地测试、提交、题解） |
| **题目页布局** | 右侧四宫格元信息 + 页面内语言下拉框 | 对齐 `vscode-pta` 简洁布局（标题 + 难度徽章 + 信息 chips + 扁平工具栏 + `样例快捷复制` 双栏卡片） |
| **洛谷特色（难度/标签）** | 题库与题目页标签不可直接点击筛选 | 保留洛谷 8 档难度色标（黄底自动深色文字），支持 6 类官方标签彩色徽章（移至题目右上角放大显示），**点击任意标签原地筛选题库**；题库列表支持「显示/隐藏标签」开关 |
| **语言与提交** | 题目页内下拉框选择，旧版提交接口在 2026-12-28 新评测机下易报找不到记录 | 像 `vscode-pta` 一样通过 **`Alt+L L` → 切换默认语言** 统一管理并按文件后缀自动匹配；直接适配 **`POST /v4.api/judge/submit/{pid}`** 新版评测接口（`opt2: boolean`）与渐进轮询 |
| **本地样例测试** | 依赖外部 CPH 插件 | **内置 C / C++ / Python 本地样例测试器**，结果输出至 `Luogu Local Test` 面板 |
| **缺省源与代码模板** | 需手动创建代码文件 | 一键「开始做题」生成带 `// @luogu pid=...` 文件头的代码，内置 **Allman 大括号风格** C/C++ 模板，支持自定义模板、占位符与 `$0` 光标定位 |
| **登录方式** | 账号密码 / 手动 Cookie | 拉起独立隔离临时 Chrome/Edge 窗口完成登录（支持账密、验证码、扫码），自动校验并保存 Cookie 至 `SecretStorage`；失败支持手动粘贴兜底 |
| **站内链接与附件** | 部分相对链接无法原地跳转 / 附件无法下载（#274） | `/problem/Pxxxx` 相对链接点击原地打开（CSP 安全），站内链接自动补全 `www.luogu.com.cn`；附件使用官方 `/problem/{pid}/attachment/{id}` 下载路由 |
| **包体积与依赖** | Webpack + React + 多运行时依赖 | **零运行时依赖**，打包仅 ~62 KB |
| **Anti-AI 标记** | 高亮渲染（#264 建议移除） | 自动过滤 `:::anti-ai[...]` 指令 |

> **说明**：本版本聚焦于刷题核心链路（题库 / 题单 / 题目 / 题解 / 本地测样例 / 提交评测），暂不包含犇犇、冬日绘板、个人专栏管理等社区功能。

## 全键盘快捷键（`Alt+L` 和弦前缀）

先按 **`Alt+L`** 松开，再按第二个键即可触发：

| 快捷键 | 功能 |
| :--- | :--- |
| `Alt+L L` | 打开洛谷快捷菜单 |
| `Alt+L B` | 浏览题库（筛选 / 搜索 / 标签 / 分页） |
| `Alt+L D` | 浏览题单广场（真实分类 + 登录完成度） |
| `Alt+L P` | 输入题号或链接打开题目 / 题单 |
| `Alt+L S` | 在当前题库页 / 题单内快速切换题目 |
| `Alt+L [` / `Alt+L ]` | 上一题 / 下一题 |
| `Alt+L Backspace` | 单面板内返回上一页 |
| `Alt+L C` | 开始做题（创建 / 打开代码并定位 `$0`） |
| `Alt+L T` | 本地测试样例 |
| `Alt+L Enter` | 提交当前代码 |
| `Alt+L R` | 查看 / 刷新最近一次评测 |
| `Alt+L X` | 查看当前题目题解 |
| `Alt+L H` | 随机跳题 |
| `Alt+L W` | 在浏览器中打开当前页面 |

## 配置项

- `lg.defaultLanguage`：默认提交与模板语言（默认 `C++20 with O2`）。
- `lg.workspaceFolder`：题解保存目录（留空则保存至当前工作区的 `Luogu` 目录或 `~/Luogu`）。
- `lg.fileNameStyle`：`pid`（默认，如 `P1001.cpp`）或 `title`（如 `P1001_A+B_Problem.cpp`）。
- `lg.cppCompilerPath`：本地测样例的 C/C++ 编译器路径（留空则继承 `C_Cpp.default.compilerPath` 或系统 PATH）。
- `lg.webviewViewColumn`：单面板打开位置（默认 `Beside`）。
- `lg.showProblemTags`：是否在题目详情页右上角默认展开彩色标签（默认 `false` 防剧透）。
- `lg.templateFiles`：按语言（`c` / `cpp` / `python` / `java`）指定外部自定义缺省源路径。

## 安装（含 VS Code 多配置文件提示）

```bash
# 默认配置文件
code --install-extension vscode-luogu-0.1.5.vsix --force

# 如果你使用独立配置文件（例如 luogu）
code --profile luogu --install-extension vscode-luogu-0.1.5.vsix --force
```

## C++ 默认模板（Allman 大括号风格）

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
