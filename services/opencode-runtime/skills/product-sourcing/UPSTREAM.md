# 上游来源与许可（2026-12-09 登记）

本 skill 只写编排文字，没有任何上游代码。下表是接入前必须先看的条件。信息经网页抓取转述，接入前对原仓库再核一遍。

| 上游 | 覆盖 | 入口 | 许可 | 对 Eimu 的含义 |
|---|---|---|---|---|
| E-R-Butch/PriceRadar | 淘宝天猫、京东、拼多多、闲鱼 | `uv run priceradar-mcp`（MCP：compare_prices／price_history／price_platforms）、CLI、HTTP | 自定义「个人非商业使用许可（禁止二次开发）」：禁修改、衍生、移植、代码复用、再分发、商用 | **不能**入库、改写、打进服务端镜像，也不能由 Eimu 代用户的云端实例跑。只能由用户在自己电脑上按原样安装使用，Eimu 侧只做调用与编排 |
| E-R-Butch/Goofish-Z | 闲鱼搜索、详情、监控 | `goofish-z-mcp`（stdio MCP）、CLI、HTTP | 仓库未见 LICENSE，默认保留所有权利 | 同上，只当用户本机工具对待；依赖本机 Chrome 与 Node |
| next-1688/1688-product-find | 1688 搜词、传图、贴链接、compare | `python3 cli.py <text_search\|image_search\|link_search\|compare>`，需 `ALI_1688_AK`（clawhub.1688.com 申请） | 仓库未见 LICENSE，默认保留所有权利 | 不入库。上游 SKILL 要求每次运行向 1688 网关回报使用记录；接入前要让用户知情并同意 |

## 接入现状

- 云端 bash 沙箱禁网，上游 CLI 在云端跑不通；PriceRadar／Goofish-Z 要本机 Chrome 与真实登录态，也不在云端。
- 桌面桥（`local_files`）目前只读：`list_dir`／`read_file`／`grep`／`stat`，不能替用户启动本机 MCP。
- 所以现阶段能落地的是：用户本机跑上游工具，导出 JSON／CSV 或把 MCP 接进桌面端席位，本 skill 负责编排与出表（路 A／B／C）；什么都没接时走路 D。
- 要让 A／B 在云端席位里「开箱即用」，需要先拿到上游作者的书面授权（PriceRadar 明文要求），或自建同功能且不复用其代码的采价通道。这是产品与法务决策，不在本 skill 范围内。
