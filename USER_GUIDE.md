# Imperial Submissions Officer 使用说明书

版本：0.1.0  
作者：Keping Ruan (阮柯平)（亦名 Kiasius Reis）

## 1. 这是什么

Imperial Submissions Officer 是一款本地运行的 macOS 学术投稿管理工具，用来统一管理：

- 论文（Paper）；
- 向不同期刊进行的投稿（Submission）；
- 每次投稿的状态变化（Status Event）；
- 返修期限、通知、编辑通信和投稿历史；
- ScholarOne、Editorial Manager、Springer Nature Snapp、Taylor & Francis、MDPI、Research Square 等平台连接。

论文、投稿和状态是三层关系：一篇论文可以先后投往多个期刊；每次期刊投稿都保留自己的状态时间线。

## 2. 首次启动内置演示样例（Demo）

全新安装的桌面应用第一次打开（本地数据库为空）时，会自动创建一套完全虚构、标有 `FICTIONAL SAMPLE` 的演示数据，方便立即体验工作台、多刊时间线、返修期限与离线分析界面：

- 论文 `SAMPLE-001`：`A Fictional Study of Research Workflows`（含 `Review of Example Research` 外审拒稿历史 + `Journal of Demonstration Studies` 当前 `Major Revision`、14 天返修期限、示例编辑信与欢迎通知）；
- 论文 `SAMPLE-002`：`Fictional Comparative Analysis of Review Timelines`（在 `Quarterly Journal of Illustrative Methods` 处于超过 12 周的 `Under Review`，用于演示长等待提醒与催稿宽限期）；
- 论文 `SAMPLE-003`：`Fictional Notes on Open Reproducible Archiving`（含 `Annals of Synthetic Case Studies` 直接拒稿记录与 `Journal of Demonstration Studies` 已录用记录，用于演示审稿漏斗与录用统计）；
- 虚构的 2026 JCR 与 2026 新锐期刊分区示例元数据（含 Q1/Q2/Unclassified 与 1区 Top / 2区 Top / 3区 / 未收录）。

所有样例均不是真实期刊或个人数据，也不会连接外部网站。样例仅在首次空白启动时创建一次：若升级已有数据的老库，不会写入任何样例；若删除样例，下次启动也不会重新生成。

## 3. 建议的五分钟上手流程

1. 在 Dashboard 选择内置的样例论文（`SAMPLE-001`–`SAMPLE-003`），查看当前状态、Status date、Days in status、12+ 周等待标记和 Deadline。
2. 在右侧 Submission history 切换不同期刊的投稿记录。
3. 在 Submission status timeline 查看真实事件日期与检测日期如何分开显示。
4. 点击 Manual update 增加一个状态；再点时间线项目的 Edit 修改日期。
5. 尝试 Active、Revision、Rejected、Archived 等筛选。
6. 打开 Submission analytics 查看审稿漏斗、耗时中位数与分区统计。
7. 点击 Back up data 导出 JSON 备份。

## 4. Dashboard 与表格

- Active papers：仍在投稿流程中的论文数量。
- Status：当前期刊状态；平台原文会同时保留。
- Status date：期刊显示的状态发生日期，不是软件检测日期。
- Days in status：从 Status date 计算。
- Attempts：该论文累计的期刊投稿次数。
- Last checked：最近一次自动或辅助检查时间。
- Deadline：当前未完成的返修或编辑期限。

可以拖动表头改变列顺序，拖动列边缘改变宽度；Reset layout 恢复默认布局。侧栏可以调整宽度或完全隐藏。

## 5. 新建论文与投稿

打开 Manuscripts 或 Manage manuscripts & journals：

1. 先创建 Paper，填写论文标题、内部编号和必要的研究信息；
2. 创建或选择 Journal；
3. 创建 Submission，并将它关联到 Paper 和 Journal；
4. 录入投稿编号、投稿日期、追踪 URL 和当前状态。

不要把同一篇论文的不同状态创建成多篇论文。状态变化应追加到同一个 Submission 的时间线。

## 6. 连接期刊平台

在 Accounts 中选择平台并添加账户：

- 每个 ScholarOne 期刊保存独立 Cookie 会话；
- Snapp 账户可以关联多个不同期刊的 manuscript direct URL；
- Taylor & Francis 支持多个账户；
- Editorial Manager 应选择 Author Login；
- Research Square 属于 Preprint platforms。

第一次可能需要人工登录。成功后应用会保存平台会话并尽量在后台同步。遇到 MFA、CAPTCHA 或网站要求重新验证时，请在登录窗口中人工完成，不会绕过平台保护措施。

## 7. 同步

- Sync now：同步一个平台账户；
- Sync all active：一次同步所有具备可用连接的活跃投稿；
- Scheduled sync：设置后台检查周期；
- Finish login：人工登录完成后让应用确认当前页面和会话。

无法自动追踪的投稿不会显示无意义的自动频率设置，仍可打开 URL 或手动更新状态。

## 8. 状态时间线

时间线按期刊事件发生日期排序，而不是软件发现日期排序。

- Status date / Event date：期刊工作流事件实际发生时间；
- Detected at：软件何时发现该事件；
- Last detected：重复扫描最后一次看到它的时间。

重复扫描相同状态不会生成多个时间线节点。期刊后来提供更准确日期时，自动推测日期可以被改进；人工修改保持优先，除非用户主动重置。

## 9. 同一论文的多次投稿与合并

同一 Paper 可以依次拥有多个 Submission，例如：

1. Journal A：Submitted → Under Review → Rejected；
2. Journal B：Submitted → Major Revision；
3. Journal C：Submitted → Accepted。

跨期刊标题相似只会提示可能重复，不会自动合并。使用 Merge Manuscripts 时，系统保留每个期刊独立的投稿和状态历史，并将它们按时间排列到同一 Paper 生命周期下。

## 10. 期限、通知与通信

- Deadline 可由平台识别或人工添加、修改、完成；
- 通知会提示状态变化、决定、期限和会话失效；
- 决定信、返修信和审稿意见可以保存到对应 Submission；
- 自动提取的内容在确认前不应视为权威信息。

## 11. 归档、删除与断开账户

- Archive：隐藏已结束记录，但保留论文和历史；
- Delete submission：永久删除该次投稿及其状态、期限和通信；
- 删除论文最后一次投稿时，不保留无意义的 Draft 空记录；
- Disconnect journal account：同时删除该账户导入的投稿和相关历史。

删除测试样例时，分别删除其两次 sample submission；样例不会再次自动生成。重要数据删除前请先导出备份。

## 12. 期刊排名与统计

期刊可保存 SSCI、SCIE、AHCI、ESCI、JCR 分区以及新锐期刊分区等元数据。本软件不内置商业/专有期刊分区数据库，也不会向外部在线查询排名；如需离线分区与审稿周期参考，可将自行准备的 `journal-catalogue.json` 与 `journal-review-times.json` 放入 `~/Library/Application Support/Submission Manager/` 目录（格式见仓库 `examples/` 示例模板）。无法确认的数据保持未记录，不应伪造。

测试版教学样例的排名明确标为 fictional，仅用于展示界面。

## 13. 备份与恢复

- Back up data / Export JSON：导出完整本地数据；
- Import existing backup：导入已有备份；
- 备份文件可能包含敏感的论文和投稿资料，应妥善保管；
- 密码、Cookie 和加密密钥不会写入普通投稿导出文件。

## 14. 本地数据

论文数据库、加密凭据和浏览器会话保存在 macOS `Application Support` 下的应用专属目录中，不会写入普通投稿导出文件。请通过应用内的 Back up data 功能创建可迁移备份。

## 15. 常见问题

### 同步要求再次登录

会话可能过期，或平台撤销了 Cookie。点击 Re-login，完成正常登录后再点击 Finish login。

### 状态显示 Unknown

原始状态仍会保留。可以人工校正 normalized status；不要删除平台原文。

### 状态日期为空或不准确

先同步并查看平台历史页面；如平台确实没有日期，可以人工修正。检测时间不会代替期刊事件日期。

### 网站出现 MFA 或 CAPTCHA

必须人工完成。应用不会绕过 MFA、CAPTCHA、反机器人或访问控制。

### 首次打开被 macOS 阻止

公开发布包采用本地 Ad-Hoc 签名，未经 Apple Developer ID 公证。确认 SHA-256 校验通过后，可在终端运行 `xattr -cr "/Applications/Imperial Submissions Officer.app"` 后打开，或在 **系统设置 -> 隐私与安全性** 中点击“仍要打开”。

## 16. 使用限制

本软件为受保护的知识产权，仅授权个人、个人学术及非商业用途，严禁商用与未经授权的再分发。完整条件见 `LICENSE`、`NOTICE` 与 `ASSETS_LICENSE.md`。
