# 中转站扫描：交给 Claude Duet 的两件事

Duet 现状（2026-12-10 官方更新）：已结束研究预览，Pro/Max/Ultra/Team 免排队，153 个国家可用（英国、瑞士、EEA 除外）；跑在自己的云端电脑上，关掉 App 也继续；能定时例行；**能启动或给 Claude Code 会话发消息（需批准）**。官方页没写它有没有 shell、出站并发和运行时长上限——这些只能实测。

分工：Claude Code 云容器扫 8 个已入库的区（store/site/vip/cloud/fun/online/shop/xyz）；Duet 扫 club、top 两个还没下载的区，并给容器保活。两边域名集合不相交，不会重扫。

## 第 1 件：保活（解决容器一闲就睡、扫描被杀）

把下面这段原样发给 Duet：

```
请建一个例行任务：每 20 分钟给我的 Claude Code 会话 session_01UekbF1gSwWQtG7EViYMAwN 发一句「保活巡检：确认 guard.sh 守护和扫描进程在跑，已完成片数在增加；没有新低价就一句话记进度」。不用把回复转给我，除非它回复里出现「新低价」或「卡住」。
```

## 第 2 件：在 Duet 自己的电脑上扫 club、top

附件：`tools/ops/suppliers/scout-relays.ts`（单文件，只依赖 Node 内置模块，Node 22 + `npx tsx` 即可跑）。

把下面这段连同附件发给 Duet：

```
先做能力自检，任何一步不行就停下告诉我卡在哪：
1. 你的电脑能不能跑命令行？跑 `node -v`，没有就装 Node 22。
2. 能不能对任意域名发 HTTPS：`curl -sS -m 10 https://v6k.top/api/status | head -c 200`。
3. 测并发：对附件跑 `npx --yes tsx scout-relays.ts discover --seeds seeds.txt`（seeds.txt 里写一行 v6k.top），看到「验证通过 1」即可。

自检通过后：
4. 用你的浏览器打开 https://czds.icann.org ，让我自己登录（你不要看密码）。在 Approved 列表里下载 club 和 top 两个区文件（.txt.gz）。
5. 抽二级域名：zcat club.txt.gz | awk '$4=="ns"{print $1}' | sed 's/\.$//' | sort -u > club.list（top 同理）。
6. 分片扫：split -l 50000 club.list p_club_ ；逐片跑 `npx --yes tsx scout-relays.ts sweep p_club_aa --conc 400 --tls 60`，跑完一片记一片，断了从没做完的那片接着跑。top 同样。
7. 每扫完一片，把库文件 sites.json 里新增的站点域名（只要域名，不要区文件内容）发给 Claude Code 会话 session_01UekbF1gSwWQtG7EViYMAwN，格式：「duet 新站：a.club b.top …」。
区文件本身只留在你自己的电脑上，不要转发、不要上传到别处（ICANN 条款）。
```

Claude Code 这边收到「duet 新站」后，写成 seeds 文件跑 `discover --seeds` 复验入库，进同一份价格监视。
