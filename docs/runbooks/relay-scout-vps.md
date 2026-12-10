# 中转站扫描器：在 VPS 上长跑（relay-scout）

给执行者（本机 Claude Code 或人）。目标：在一台**专用 VPS**（不是生产机）上，用 CZDS 区文件全量扫描 new-api 系中转站，结果落在 VPS 的 `sites.json`。
真源文件（分支 `claude/laughing-archimedes-2bj6o2`，目录 `tools/ops/suppliers/`）：`scout-relays.ts`、`relay-scout-pipeline.sh`、`relay-scout-tier.awk`。三个文件放同一目录即可，只依赖 Node 22 + curl + jq，不需要 npm install。

## 硬规则
- 密码只在 VPS 上由用户自己输入写进 `/etc/relay-scout.env`（600）。**不得**回显、写日志、进仓库、发给任何人。需要用户输入时，停下来让用户在 VPS 终端自己敲。
- 只在专用 VPS 跑。先问清楚哪一台是生产机，生产机一律不碰。
- 只读公开端点（`/api/status`、`/api/pricing`），不登录、不下单、不花钱。
- CZDS 返回 403/429 就停下报告，不重试轰炸；同一错误 2 次未过就停手报告事实。

## 步骤
1. **登上专用 VPS，装依赖**
   ```bash
   apt update && apt install -y curl jq tmux git
   curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt install -y nodejs
   mkdir -p /root/relay-scout && cd /root/relay-scout
   git clone --depth 1 -b claude/laughing-archimedes-2bj6o2 https://github.com/tinchak0207/Eimu.git src   # 私有库：用户提供 PAT，或改用 scp 传三个文件
   cp src/tools/ops/suppliers/{scout-relays.ts,relay-scout-pipeline.sh,relay-scout-tier.awk} . && chmod +x relay-scout-pipeline.sh
   ```
2. **让用户自己写凭证**（执行者不要经手密码）
   ```bash
   install -m 600 /dev/null /etc/relay-scout.env
   # 用户在 VPS 终端里运行：  nano /etc/relay-scout.env  写入
   #   CZDS_USER=邮箱
   #   CZDS_PASS=密码
   ```
3. **只检查不下载**：`CHECK_ONLY=1 ./relay-scout-pipeline.sh`
   - 期望：打印出口 IP → `已获批可下载的区：…` → 每个区 `HEAD → HTTP 200`。
   - `认证失败 HTTP 401`＝账号密码不对；清单为空＝审批还没同步；HEAD 403/429＝限频或 IP 被拒，停手报告。
4. **校准并发（必做）**：不同机器的出站能力差很多，过高并发会因排队超时误杀站（容器实测：并发 4000 召回 89%，并发 400 召回 99%）。
   ```bash
   npx --yes tsx scout-relays.ts discover --days 30 --pages 3 --hops 2          # 先拿到约 100+ 个已知真站
   export RELAY_SCOUT_DB=$PWD/sites.json
   jq -r 'keys[]' sites.json | sed -E 's#^https?://##' > known_hosts.txt
   # 同一份清单，在不同并发下各跑一遍，命中数 ÷ 清单行数 ＝ 召回率；取「召回 ≥ 98% 的最大并发」
   rm -f calib.json; RELAY_SCOUT_DB=$PWD/calib.json npx --yes tsx scout-relays.ts sweep known_hosts.txt --conc 400  --tls 60   --hs 6000 --fast 9000
   rm -f calib.json; RELAY_SCOUT_DB=$PWD/calib.json npx --yes tsx scout-relays.ts sweep known_hosts.txt --conc 2000 --tls 800  --hs 5000 --fast 8000
   rm -f calib.json; RELAY_SCOUT_DB=$PWD/calib.json npx --yes tsx scout-relays.ts sweep known_hosts.txt --conc 4000 --tls 2000 --hs 5000 --fast 8000
   ```
   输出里 `命中 N` 对比清单行数。选定的参数写进环境变量 `SWEEP_ARGS`（例：`--conc 2000 --tls 800 --hs 5000 --fast 8000`）。
5. **启动全量**（tmux 里跑，断线不影响；中断后重跑同一命令即断点续跑）
   ```bash
   tmux new -s scout
   export UV_THREADPOOL_SIZE=64
   TIERS="1 2" SWEEP_ARGS="<第4步选定的参数>" ./relay-scout-pipeline.sh
   ```
   顺序 T1A（阿里云/dnspod/spaceship）→ T1（其余）→ T2（注册商默认 NS）；纯停放档默认不扫。日志里每 15 秒一行 `N/总数 解析成功 … DNS失败 … 命中 … 速度/s`。
6. **每日增量**：`crontab -e` 加一行（`flock` 防重叠）
   ```
   17 3 * * * set -a; . /etc/relay-scout.env; set +a; cd /root/relay-scout && flock -n /tmp/relay-scout.lock env TIERS="1 2" SWEEP_ARGS="<参数>" ./relay-scout-pipeline.sh >> pipeline.log 2>&1
   ```
7. **看结果**
   ```bash
   RELAY_SCOUT_DB=/root/relay-scout/sites.json npx --yes tsx scout-relays.ts watch --top 5      # 四个目标模型的最低价
   RELAY_SCOUT_DB=/root/relay-scout/sites.json npx --yes tsx scout-relays.ts coverage
   ```
   把 `watch` 输出和 `sites.json` 的站数回报用户。

## 已知事实（别重新踩）
- 容器自带 UDP DNS 高并发大面积超时，所以引擎默认走 DoH（dns.google + cloudflare-dns.com）；DoH 目前约 1000 次/秒上限，是全量速度的天花板。DNS 三次仍失败的域名写入 `dns-fail.<pid>.txt`，补扫：`sweep` 这个文件。
- 区文件的停放档（afternic、verify.hn、dns-parking、sedo…）占大头（xyz 区约 70%），默认跳过；已知站的 NS 全在 cloudflare/hichina/dnspod/spaceship，没有一个在停放商下。
- 价目不公开（`/api/pricing` 要登录）的站只会记一条空报价，需要人工问价。
