<p align="center">
  <img src="./desktop/assets/app-icon.png" alt="Imperial Submissions Officer" width="96" height="96" />
</p>

<h1 align="center">Imperial Submissions Officer（帝国投稿官）</h1>

<p align="center">
  一款面向科研人员的本地优先（Local-First）macOS 桌面端学术投稿管理与分析工具，用于统一追踪论文投稿状态、审稿周期、催稿宽限期以及离线期刊分区组合。
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="#核心优势">核心优势</a> ·
  <a href="#支持的投稿与预印本平台">支持平台</a> ·
  <a href="#界面实拍内置-demo-样例">界面截图</a> ·
  <a href="#安装方式">安装方式</a> ·
  <a href="./SECURITY.md">安全模型</a>
</p>

<p align="center">
  <a href="https://github.com/Kiasius/imperial-submissions-officer/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Kiasius/imperial-submissions-officer/ci.yml?branch=main&style=flat-square&label=CI" /></a>
  <img alt="macOS Apple Silicon" src="https://img.shields.io/badge/macOS-Apple%20Silicon%20(arm64)-0f172a?style=flat-square&logo=apple&logoColor=white" />
  <img alt="本地 SQLite" src="https://img.shields.io/badge/存储-本地%20SQLite-16887f?style=flat-square" />
  <img alt="空闲 CPU" src="https://img.shields.io/badge/空闲%20CPU-0.0%25%20中位数-28CD72?style=flat-square" />
  <a href="./LICENSE"><img alt="非商业严格版权保护" src="https://img.shields.io/badge/License-非商业严格版权保护-b91c1c?style=flat-square" /></a>
</p>

<p align="center">
  <img src="./docs/demo-workbench.png" alt="Imperial Submissions Officer 主工作台与右侧详情栏（内置虚构 Demo 样例，展示状态日期、返修期限与 JCR/新锐分区）" width="100%" />
</p>

所有数据保存在本机 SQLite 数据库中，无云端账号、无遥测上报、无第三方托管服务。

## 解决什么问题

同时管理多篇在投论文时，ScholarOne、Editorial Manager、Springer Nature SNAPP、Taylor & Francis、MDPI、Research Square 和 SSRN 的状态分散在多个网页和表格中，容易混淆期刊真实状态日期与软件检查日期，也难以系统复盘跨期刊改投周期。

Imperial Submissions Officer 以三层关系（`论文 Paper -> 多次投稿 Submission -> 状态事件 Status Event`）在本地工作台统一管理整个学术发表周期。

## 核心优势

- **7 大主流学术平台统一聚合 + 期刊级会话隔离**：同时覆盖 ScholarOne、Editorial Manager / Elsevier、Springer Nature SNAPP、Taylor & Francis、MDPI SuSy、Research Square 与 SSRN；每个期刊站点或账户拥有独立的 Chromium Cookie 分区，绝不串号，遇到 MFA / CAPTCHA / Cloudflare 时优雅暂停交回人工登录，不触碰出版商安全边界。
- **严格区分“期刊真实事件日期”与“检查日期”**：后台轮询不会覆盖期刊原始状态日期，也不会因为重复检查生成冗余节点、重置等待天数，或在平台缺失决定日期时伪造 `0d` 审稿耗时。
- **完整保留多刊改投生命周期**：同一篇论文的直接拒稿（Desk Reject）、外审后拒稿、`.R1`/`.R2` 返修与改投全部按时间串联，告别 Excel 改投一次就覆盖旧历史的问题。
- **人工修正永远优先**：平台偶发状态表述模糊或日期滞后时，用户手工修正的标题、状态或日期保存在独立覆盖表中，后续自动同步绝不覆盖，同时保留最新自动观测值供随时一键还原。
- **面向科研复盘的离线投稿分析**：内置审稿漏斗（清晰区分**确认直接拒稿**与**外审后拒稿**）、各阶段中位耗时、**12 周长等待预警 + 2 个月催稿宽限期追踪**、月度投稿/决定节奏柱状图，以及基于用户本地目录的 **2026 JCR 与 2026 新锐期刊分区表（XR-Scholar）** 组合统计与 `SSCI / AHCI / SCIE / ESCI / 未收录` 点击钻取明细。
- **100% 本地优先隐私安全 + 极低空闲开销**：未发表论文标题、审稿信件、SQLite（`0600` 权限）与可选 macOS Keychain 加密凭据全部仅留在你的 Mac 上，零云端依赖、零遥测；后台隐藏同步窗口空闲 3 分钟自动销毁回收内存（空闲 CPU 中位数 `0.00%`、唤醒 `0.00/s`）；全新空白安装首次打开即带 3 篇虚构 Demo 论文，开箱即可完整体验。

### 与传统管理方式对比

| 维度 | Excel / Notion 手工表格 | 浏览器书签逐个登录 | Imperial Submissions Officer |
| --- | --- | --- | --- |
| 多平台状态同步 | 纯手工复制粘贴 | 逐个打开网页、反复登录 | 7 大平台一键同步 + 本地定时后台巡检 |
| 多期刊会话隔离 | 无 | 同浏览器 Cookie 易在期刊间串号 | 每个期刊站点 / 账户独立 Chromium 分区 |
| 跨期刊改投历史 | 扁平表格易覆盖或割裂记录 | 拒稿归档后难以回溯 | 三层模型完整串联 `论文 -> 多次投稿 -> 时间线` |
| 期刊日期与检查时间 | 极易混为一谈 | 仅能看当前单点状态 | 严格分离并自动折叠轮询噪声，耗时统计更真实 |
| 投稿复盘与分区分析 | 手写公式，耗时易错 | 无 | 内置漏斗、中位耗时、12 周预警与 JCR / 新锐分区钻取 |
| 未发表稿件隐私 | 常托管于第三方云文档 | 分散残留于日常浏览器 | 100% 本机 SQLite（`0600`）+ Keychain，零遥测 |

## 支持的投稿与预印本平台

| 平台 | 会话隔离机制 | 说明 |
| --- | --- | --- |
| **ScholarOne Manuscripts** | 按期刊站点独立隔离 Chromium Cookie 分区 | 扫描 Author Center、Submitted Manuscripts、Manuscripts with Decisions 及返修轮次（`.R1`、`.R2`） |
| **Editorial Manager / Elsevier** | 按期刊代码独立隔离分区 | 兼容 `default2.aspx` 异步 `iframe#content`、`mainpage.html` 欢迎页与 Author Main Menu |
| **Springer Nature SNAPP** | 复用单一 Springer Nature 账户扫描多个稿件 UUID | 自动打开客户端渲染的 Show history 对话框；例行同步自动跳过已拒稿/已录用/已归档稿件 |
| **Taylor & Francis Submission Portal** | 支持多账户独立隔离 | 读取 `rp.tandfonline.com` 看板与审计日志，稿件严格绑定至归属账户 |
| **MDPI SuSy** | 独立账户分区 | 解析全部稿件状态表，不伪造缺失决定日期的 `0d` 耗时 |
| **Research Square** | 独立账户分区 | 将私密审稿时间线与公开预印本发布日期独立记录，不混入期刊状态 |
| **SSRN** | 独立账户分区 | 读取 My Papers 摘要编号、创建日期与更新日期 |

软件绝不绕过 CAPTCHA、Cloudflare 验证、MFA 多因素认证或付费墙，也不会自动代用户同意非必要追踪 Cookie。遇到需要人工验证或隐私授权的页面时，后台同步会安全暂停并标记为 `LOGIN_REQUIRED`，供用户在内置受管浏览器窗口内手工完成操作。用户须自行遵守各出版商平台的服务条款。

## 实测系统资源占用

测试环境：Apple Silicon macOS（Electron 43，Node 22/26，20 个已连接出版商账户，42 条投稿记录；采样范围为完整 Electron 进程树）：

| 指标 | 测试条件 | 实测值 |
| --- | --- | --- |
| CPU 占用 | 主窗口打开、空闲稳态采样 120 秒 | 均值 `0.22%`（中位数 `0.00%`） |
| 空闲唤醒（Idle Wakeups） | 空闲稳态采样 120 秒 | `0.00 / s` |
| 常驻内存（RSS） | 空闲稳态（后台渲染进程 3 分钟自动回收） | `~230–310 MB` |
| 同步峰值内存 | 多账户并发同步期间（进程树物理内存峰值 / 总 RSS） | `~457 MB` 物理内存 / `~547 MB` 总 RSS |
| SQLite 数据库体积 | 默认每账户保留 `40` 条同步日志（`VACUUM` 后） | `~1.6–2.0 MB` |

后台同步窗口在同步完成并落盘 Cookie 与存储后，空闲 3 分钟会自动销毁回收进程内存；同步日志在每次写入时持续按每账户 `40` 条自动裁剪。

## 运行要求

- **预编译发布包**：macOS 13+，**Apple Silicon（`arm64`）**。目前暂不提供 Intel（`x86_64`）预编译包，Intel Mac 用户请从源码构建。
- **源码构建**：Node.js `>= 22.13.0`、npm，以及 Xcode Command Line Tools（`xcode-select --install`，用于编译 `better-sqlite3` 原生模块）。

## 安装方式

### 方式一：下载预编译 macOS 安装包（`arm64`）

1. 前往 [GitHub Releases](https://github.com/Kiasius/imperial-submissions-officer/releases) 下载 `Imperial-Submissions-Officer-v0.1.0-mac-arm64.zip` 与 `SHA256SUMS.txt`。
2. 校验文件完整性：

```bash
shasum -a 256 -c SHA256SUMS.txt
```

3. 解压后将 `Imperial Submissions Officer.app` 拖入 `/Applications`。

#### 首次打开说明（未公证 / Ad-Hoc 签名版本）

公开发布包采用本地 Ad-Hoc 签名，未经 Apple Developer ID 公证。首次打开时 macOS Gatekeeper 可能会提示无法验证开发者。在确认 SHA-256 校验一致后，可通过以下任一方式打开：

- **终端方式**：

```bash
xattr -cr "/Applications/Imperial Submissions Officer.app"
open "/Applications/Imperial Submissions Officer.app"
```

- **系统设置方式**：先尝试双击打开一次，再进入 **系统设置 -> 隐私与安全性**，点击 **仍要打开**。

### 方式二：从源码运行与打包

```bash
git clone https://github.com/Kiasius/imperial-submissions-officer.git
cd imperial-submissions-officer
npm ci
npm run desktop:start
```

打包本地 macOS `.app`（Apple Silicon 产物在 `release/mac-arm64/`，Intel 产物在 `release/mac/`）：

```bash
npm run desktop:build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dir
# Apple Silicon：
codesign --force --deep --sign - "release/mac-arm64/Imperial Submissions Officer.app"
# Intel x64：
# codesign --force --deep --sign - "release/mac/Imperial Submissions Officer.app"
```

执行完整发布打包（独立 `/tmp` staging 目录构建、自动附带法律声明、生成 `SHA256SUMS.txt` 并执行产物路径残留取证审计）：

```bash
npm run desktop:release
```

## 界面实拍（内置 Demo 样例）

以下截图均直接截取自软件首次启动自动加载的虚构 Demo 数据（`SAMPLE-001`–`SAMPLE-003`）：

- **工作台（Papers）与右侧详情栏** *（见顶部首图）*：支持拖拽排序与列宽调整（`Paper`、`Journal`、`Status`、`Status date`、`Days in status`、`Attempts`、`Last checked`、`JCR (2026)`、`新锐 (2026)`），内置待处理、等待超过 12 周、JCR 分区与新锐分区/Top 期刊快捷筛选；右侧同步展示 2026 JCR 与新锐分区卡片、返修倒计时与多刊投稿历史。全新空白安装首次启动时会自动加载 3 篇明确标为虚构的演示论文（`SAMPLE-001`–`SAMPLE-003`），删除后不会再自动生成，也不会影响已有真实数据的本地数据库。
- **全局状态时间线与平台连接面板**：完整呈现跨论文期刊事件时间线（自动折叠轮询噪声，期刊真实日期与首次检测时间分列显示并支持逐条编辑），右侧集中管理 7 大平台连接、本地定时调度器以及 JSON 一键备份/恢复。

<p align="center">
  <img src="./docs/demo-detail-timeline.png" alt="全局状态时间线与 7 大出版商平台连接及本地 JSON 备份面板" width="100%" />
</p>

- **离线投稿分析（审稿漏斗、耗时与长等待队列）**：基于真实期刊日期离线计算外审进入率、录用率、首次审稿决定中位耗时、录用耗时，以及 `84+ days (12w+)` 长等待分布与等待最久稿件提醒。

<p align="center">
  <img src="./docs/demo-analytics.png" alt="离线投稿分析页面：审稿漏斗、中位耗时分布与 12 周以上长等待提醒" width="100%" />
</p>

- **期刊分区、索引覆盖与点击钻取**：并列统计 2026 JCR 分区与 2026 新锐期刊分区（含 Top 期刊数），支持点击 `SSCI`、`AHCI`、`SCIE`、`ESCI` 或 `Unclassified / 未收录` 卡片展开对应期刊与稿件明细，并记录催稿与 2 个月宽限期状态；分区与分析明细标签会根据 macOS 系统语言自动切换简体中文与英文。

<p align="center">
  <img src="./docs/demo-analytics-portfolio.png" alt="2026 JCR 与新锐分区统计表及 SSCI 索引点击钻取明细" width="100%" />
</p>

## 本地存储与隐私

所有本地数据保存在 `~/Library/Application Support/Submission Manager/`（目录权限 `0700`，数据库权限 `0600`）：

- `submission-manager.sqlite`：论文、投稿、状态事件、返修期限、编辑通信与定量保留的同步日志。
- `Partitions/`：按账户隔离的 Chromium 浏览器配置目录（启动时自动清理超限一次性缓存与孤儿分区）。
- `journal-catalogue.json` 与 `journal-review-times.json` *(可选，由用户自行准备)*：将个人本地期刊分区与审稿周期参考文件放入此目录即可完全离线加载。本仓库及预编译安装包**不内置任何第三方商业/专有期刊分区数据库**，文件格式示例请参阅 [examples/journal-catalogue.example.json](./examples/journal-catalogue.example.json) 与 [examples/journal-review-times.example.json](./examples/journal-review-times.example.json)。
- 可选保存的账户凭据使用 macOS Keychain / Electron `safeStorage` 加密存储，不会进入日志或 JSON/CSV 导出文件。

完整的安全边界与外联域名白名单见 [SECURITY.md](./SECURITY.md)。

## 运行离线测试

全部单元测试可完全离线运行：

```bash
npx tsc --noEmit
npm run lint
npx tsx --test tests/*.test.ts
npm run desktop:test
npm run build
node --test tests/rendered-html.test.mjs
```

## 相关文档

- [ARCHITECTURE.md](./ARCHITECTURE.md) - 模块架构与数据流
- [DATABASE.md](./DATABASE.md) - SQLite 表结构与迁移策略
- [TRACKING_ADAPTERS.md](./TRACKING_ADAPTERS.md) - 各平台解析契约与状态对账规则
- [SECURITY.md](./SECURITY.md) - 进程隔离、凭据加密与漏洞私密上报
- [CHANGELOG.md](./CHANGELOG.md) - 版本变更记录
- [CONTRIBUTING.md](./CONTRIBUTING.md) - 开发与贡献规范

## 版权与非商业许可声明

Copyright © 2026 **Keping Ruan (阮柯平)**（亦名 **Kiasius Reis**）. All rights reserved.

本项目采用严格的 **非商业源码可见许可协议（Non-Commercial Source-Available License）**（详见 [LICENSE](./LICENSE)）：

- **允许**：浏览源码，在个人自有设备上编译与运行本软件（仅限个人、个人学术研究及非商业评估用途），以及仅限用于向官方仓库提交 Pull Request 的 GitHub 平台内 Fork。
- **未经书面授权严格禁止**：任何商业用途、收费/营利性服务、企业或机构生产部署、SaaS/云端托管服务、转售、再许可、未经许可的源码或二进制再分发，以及复用项目名称、品牌 Logo 与图标资产。

完整条款、上游开源组件许可清单及第三方商标无关联免责声明请参阅 [LICENSE](./LICENSE)、[NOTICE](./NOTICE) 及 [desktop/assets/ASSETS_LICENSE.md](./desktop/assets/ASSETS_LICENSE.md)。
