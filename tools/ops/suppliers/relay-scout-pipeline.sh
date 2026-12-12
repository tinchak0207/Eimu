#!/usr/bin/env bash
# 中转站全量/增量扫描流水线：CZDS 区文件 → 与上次的差集 → 分片 sweep → 断点续跑。
# 在一台**单独的扫描 VPS** 上跑（别用生产机），cron 每天一次；首轮是全量，之后只扫新增域名。
#
# 部署：
#   1. scp 本文件与 scout-relays.ts 到 VPS 同一目录；装 node 22、jq、curl、unbound
#   2. /etc/relay-scout.env（chmod 600，绝不进仓库）：
#        CZDS_USER=你的邮箱
#        CZDS_PASS=你的密码
#        CONC=500            # 并发，先用 50k 样本校准
#        PREFIXES=www,api,ai,gateway,newapi
#   3. crontab：  17 3 * * *  flock -n /tmp/relay-scout.lock /root/relay-scout/relay-scout-pipeline.sh >> /root/relay-scout/pipeline.log 2>&1
#
# 排障：CHECK_ONLY=1 ./relay-scout-pipeline.sh（只认证+列区+HEAD，不下载）
# 可调：RELAY_SCOUT_HOME（默认脚本所在目录）、SKIP_DOWNLOAD=1（只重跑处理，不连 CZDS）、PART_LINES（分片行数，默认 50000）、TIERS（默认 "1 2"，加 3 才扫停放档）、SWEEP_ARGS
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOME_DIR="${RELAY_SCOUT_HOME:-$HERE}"
ENV_FILE="${RELAY_SCOUT_ENV:-/etc/relay-scout.env}"
[ -f "$ENV_FILE" ] && set -a && . "$ENV_FILE" && set +a
CONC="${CONC:-500}"
PREFIXES="${PREFIXES:-www,api,ai,gateway,newapi}"
PART_LINES="${PART_LINES:-50000}"
SCOUT="$HERE/scout-relays.ts"
export UV_THREADPOOL_SIZE=128   # Node 默认 4 个解析线程，是全量扫的第一瓶颈

ZONES="$HOME_DIR/zones"; WORK="$HOME_DIR/work"; SEEN="$HOME_DIR/seen"
mkdir -p "$ZONES" "$WORK" "$SEEN"
RUN="${RUN_DIR:-$WORK/run-$(date +%F)}"   # 跨天续跑时用 RUN_DIR 固定目录，避免午夜新建空目录
[ -f "$RUN/complete" ] && { echo "$(date -Is) 今日已完成，退出"; exit 0; }

# 1) 下载所有已获批的区文件（令牌 24h 有效）。每一步都打印 HTTP 状态码，失败原因一眼可见。
#    CHECK_ONLY=1：只认证、列出已获批的区、对每个区发 HEAD 看能不能下，不下载（排障用）。
if [ -z "${SKIP_DOWNLOAD:-}" ]; then
  echo "$(date -Is) 本机出口 IP：$(curl -fsS -m 10 https://api.ipify.org || echo 未知)"
  AUTH_OUT="$(curl -sS -w '\n%{http_code}' -X POST https://account-api.icann.org/api/authenticate -H 'Content-Type: application/json' \
    -d "$(jq -n --arg u "$CZDS_USER" --arg p "$CZDS_PASS" '{username:$u,password:$p}')")"
  AUTH_CODE="${AUTH_OUT##*$'\n'}"; AUTH_BODY="${AUTH_OUT%$'\n'*}"
  TOKEN="$(printf '%s' "$AUTH_BODY" | jq -r '.accessToken // empty' 2>/dev/null || true)"
  [ -n "$TOKEN" ] || { echo "CZDS 认证失败 HTTP $AUTH_CODE：$(printf '%s' "$AUTH_BODY" | head -c 300)"; exit 1; }
  LINKS_OUT="$(curl -sS -w '\n%{http_code}' -H "Authorization: Bearer $TOKEN" https://czds-api.icann.org/czds/downloads/links)"
  LINKS_CODE="${LINKS_OUT##*$'\n'}"; LINKS_BODY="${LINKS_OUT%$'\n'*}"
  [ "$LINKS_CODE" = 200 ] || { echo "取下载清单失败 HTTP $LINKS_CODE：$(printf '%s' "$LINKS_BODY" | head -c 300)"; exit 1; }
  echo "$(date -Is) 已获批可下载的区：$(printf '%s' "$LINKS_BODY" | jq -r '[.[] | split("/") | last | sub("\\.zone$";"")] | join(" ")')"
  printf '%s' "$LINKS_BODY" | jq -r '.[]' | while read -r url; do
    tld="$(basename "$url" .zone)"
    if [ -n "${CHECK_ONLY:-}" ]; then
      echo "  $tld HEAD → HTTP $(curl -sS -o /dev/null -I -w '%{http_code} %{size_download}' -H "Authorization: Bearer $TOKEN" "$url")"; continue
    fi
    echo "$(date -Is) 下载 $tld"
    code="$(curl -sS -w '%{http_code}' -H "Authorization: Bearer $TOKEN" -o "$ZONES/$tld.zone.gz.tmp" "$url" || echo 000)"
    if [ "$code" = 200 ] && gzip -t "$ZONES/$tld.zone.gz.tmp" 2>/dev/null; then mv "$ZONES/$tld.zone.gz.tmp" "$ZONES/$tld.zone.gz"
    else echo "  $tld 下载失败 HTTP $code（沿用旧文件，若有）：$(head -c 200 "$ZONES/$tld.zone.gz.tmp" 2>/dev/null | tr -d '\0')"; rm -f "$ZONES/$tld.zone.gz.tmp"; fi
  done
  [ -n "${CHECK_ONLY:-}" ] && exit 0
fi

# 2) 按 NS 分档并与上次做差集（首轮 seen 为空＝全量）。档位依据（2026-12-10 实测）：
#    T3＝NS 全是停放/过期/拍卖商（afternic、verify.hn、dns-parking、sedo…；xyz 区 70% 在此，抽样 14/14 解析到同两个停放 IP）→ 默认跳过
#    T2＝NS 是注册商/主机商默认（domaincontrol、registrar-servers…）；T1＝其余（cloudflare、阿里、dnspod、spaceship、自建…）
#    T1A＝T1 里的 hichina/alidns/dnspod/spaceship（已知站全在这几家），最先扫；顺序 T1A → T1 → T2，TIERS=3 才扫停放档
TIERS="${TIERS:-1 2}"
mkdir -p "$RUN/parts"
if [ ! -f "$RUN/todo.txt" ]; then
  : > "$RUN/todo.txt"
  for tier in 1A 1 2 3; do
    case " $TIERS " in *" ${tier%A} "*) ;; *) continue;; esac
    : > "$WORK/tier-$tier.new"
    for f in "$ZONES"/*.zone.gz; do
      [ -e "$f" ] || continue
      tld="$(basename "$f" .zone.gz)"
      tf="$WORK/$tld.today.t$tier.txt"
      zcat "$f" | awk -f "$HERE/relay-scout-tier.awk" | awk -F'\t' -v want="$tier" -v tld="$tld" '$1!=tld && $2==want {print $1}' | sort -u > "$tf"
      if [ -s "$SEEN/$tld.t$tier.txt" ]; then comm -13 "$SEEN/$tld.t$tier.txt" "$tf"; else cat "$tf"; fi >> "$WORK/tier-$tier.new"
    done
    echo "$(date -Is) T$tier 待扫 $(wc -l < "$WORK/tier-$tier.new")"
    shuf "$WORK/tier-$tier.new" >> "$RUN/todo.txt"   # 档内打乱，避免连续打同一家注册商/IP 段；档间保持优先序
  done
  split -l "$PART_LINES" -d -a 5 "$RUN/todo.txt" "$RUN/parts/p_"
fi

# 3) 分片 sweep，断点续跑（每片完成才打标记）。出站限速约 50 连接/秒的环境用默认参数；普通 VPS 调高 SWEEP_ARGS。
SWEEP_ARGS="${SWEEP_ARGS:---conc 400 --tls 60 --hs 6000 --fast 9000}"
for part in "$RUN"/parts/p_*; do
  [ -e "$part" ] || continue
  case "$part" in *.done) continue;; esac
  [ -f "$part.done" ] && continue
  echo "$(date -Is) 扫 $(basename "$part")（$(wc -l < "$part") 域名）"
  RELAY_SCOUT_DB="$HOME_DIR/sites.json" npx --yes tsx "$SCOUT" sweep "$part" $SWEEP_ARGS && touch "$part.done"
done

# 4) 全部完成：更新 seen、留痕、清旧
for f in "$WORK"/*.today.t*.txt; do [ -e "$f" ] || continue; bn="$(basename "$f")"; cp "$f" "$SEEN/${bn/.today./.}"; done
touch "$RUN/complete"
ls -dt "$WORK"/run-* | tail -n +3 | xargs -r rm -rf
echo "$(date -Is) 完成。库：$HOME_DIR/sites.json"
RELAY_SCOUT_DB="$HOME_DIR/sites.json" npx --yes tsx "$SCOUT" coverage || true
