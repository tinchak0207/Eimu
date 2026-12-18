"use client";

// 「作品详情」二级视图（PRD §3.1-C）：整片 → 镜头墙 → 单镜新旧对照 → 用这条 → 发布/分享。
// 逻辑与 WorksClient（/works 页）同一组接口、同一套话术；区别只是留在右侧玻璃面内、
// 「带镜号去修改」直接预填左侧输入框而不是跳页。
import { useLiveCanvas } from "@/lib/library/canvas-live";
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Download, Share2, Undo2 } from "lucide-react";
import {
  adoptVersion,
  fetchMaster,
  fetchReview,
  publishShare,
  revokeShare,
  type MasterReceipt,
  type ProjectReview,
} from "@/lib/canvas/review-client";
import { useCreativeProjects } from "@/hooks/use-creative-projects";
import { refFromProject } from "@/lib/library/asset-ref";
import {
  closeLibrary,
  getLibraryBridge,
  openLibraryCanvasProject,
  showLibraryToast,
} from "@/lib/library/library-store";
import { toSimplified } from "@/lib/traditional-to-simplified";
import { cn } from "@/lib/utils";
import { CanvasProjectPreview, getCachedProjectStat, useProjectPreviewVersion } from "./CanvasProjectPreview";
import { bringIntoChat, prefillAndClose } from "./library-actions";
import { MediaThumb, SOFT_BTN, PRIMARY_BTN, StatusLine } from "./library-ui";
import { BTN_PRIMARY_LG, BTN_SOFT_LG, ChipRow, FilterChipLg, SectionHeading, useDetailHeader } from "./library-kit";

type Shot = ProjectReview["shots"][number];

const STATE_LABEL: Record<Shot["state"], string> = {
  ready: "可直接用",
  stale: "改过，旧稿待重做",
  pending: "生成中",
  failed: "失败，可单独补跑",
  empty: "还没出",
};

const STATE_TONE: Record<Shot["state"], string> = {
  ready: "text-ios-green",
  stale: "text-ios-orange",
  pending: "text-ios-blue",
  failed: "text-ios-red",
  empty: "text-foreground/50",
};

const STATE_DOT: Record<Shot["state"], string> = {
  ready: "bg-ios-green",
  stale: "bg-ios-orange",
  pending: "bg-ios-blue",
  failed: "bg-ios-red",
  empty: "bg-foreground/30",
};

export function WorksDetailPanel({
  projectId,
  title,
  onBack,
}: {
  projectId: string;
  title: string;
  onBack: () => void;
}) {
  const [review, setReview] = useState<ProjectReview | null>(null);
  const [master, setMaster] = useState<MasterReceipt | null>(null);
  const [error, setError] = useState("");
  const [episode, setEpisode] = useState<number | null>(null);
  const [openShot, setOpenShot] = useState<string | null>(null);
  const [compare, setCompare] = useState<string | null>(null);
  const [myShareId, setMyShareId] = useState("");
  const [busy, setBusy] = useState(false);
  const creative = useCreativeProjects();
  const live = useLiveCanvas();
  useProjectPreviewVersion();

  const load = useCallback(async () => {
    setError("");
    try {
      const [r, m] = await Promise.all([fetchReview(projectId), fetchMaster(projectId)]);
      setReview(r);
      setMaster(m);
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取作品失败");
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const shots = (review?.shots ?? []).filter((s) => episode === null || s.episodeNo === episode);
  const current = review?.shots.find((s) => s.nodeId === openShot) ?? null;
  const displayTitle = toSimplified(review?.title || title || "未命名作品");
  const cachedStat = getCachedProjectStat(projectId);
  const fallbackNodeCount = cachedStat?.nodeCount ?? 1;
  const hasMaster = Boolean(master?.hasCut && master.latest);
  const isEmptyCanvas = Boolean(review && review.shots.length === 0 && !hasMaster);

  async function adopt(shot: Shot, pick: { version?: string; candidateId?: string }, label: string) {
    if (!review || busy) return;
    setBusy(true);
    try {
      setReview(await adoptVersion(review.projectId, shot.nodeId, pick));
      showLibraryToast(`${label}，其余镜头、台词、配乐没有动`);
      setCompare(null);
    } catch (e) {
      showLibraryToast(e instanceof Error ? e.message : "没有改成，原样保留");
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    if (!review || busy) return;
    setBusy(true);
    try {
      const id = await publishShare(review.projectId);
      setMyShareId(id);
      await navigator.clipboard?.writeText(`${location.origin}/works?share=${id}`).catch(() => undefined);
      showLibraryToast("已发布这一刻的版本，链接已复制；之后你再改，不影响已发布的这份");
    } catch (e) {
      showLibraryToast(e instanceof Error ? e.message : "发布失败");
    } finally {
      setBusy(false);
    }
  }

  async function copyShareLink() {
    if (!myShareId) return;
    try {
      await navigator.clipboard?.writeText(`${location.origin}/works?share=${myShareId}`);
      showLibraryToast("已复制分享链接");
    } catch {
      showLibraryToast("未能写入剪贴板，请手动复制地址栏链接");
    }
  }

  async function unshare() {
    if (!myShareId || busy) return;
    setBusy(true);
    try {
      await revokeShare(myShareId);
      setMyShareId("");
      showLibraryToast("已撤销，对方再打开会看到「已撤销」");
    } catch (e) {
      showLibraryToast(e instanceof Error ? e.message : "撤销失败");
    } finally {
      setBusy(false);
    }
  }

  /** 恢复到画布舞台：优先直接打开该画布项目，未挂载时退回关联对话切换。 */
  async function openInCanvas() {
    if (typeof openLibraryCanvasProject === "function") {
      try {
        if (await openLibraryCanvasProject(projectId)) {
          closeLibrary();
          return;
        }
      } catch {
        /* 退回关联对话路径 */
      }
    }
    const chat = creative.projects
      .flatMap((p) => p.chats)
      .find((c) => c.canvasIds.includes(projectId) || c.primaryCanvasId === projectId);
    const bridge = getLibraryBridge();
    if (!chat || !bridge) {
      showLibraryToast("这部作品还没有挂载到可打开的对话，可以先「带入对话继续编排」。");
      return;
    }
    if (await bridge.switchSession(chat.sessionId)) closeLibrary();
    else showLibraryToast("没能打开，当前对话与画布原样保留。");
  }

  // 面板头：列表态＝《作品名》；点开单镜＝「第 N 镜」，返回先退镜头再退作品。
  useDetailHeader({
    title: current ? `第 ${current.shotNumber} 镜` : `《${displayTitle}》`,
    onBack: current ? () => setOpenShot(null) : onBack,
  });

  const shareControl = myShareId ? (
    <div className="flex h-11 items-center gap-1 rounded-full bg-ios-green/[0.12] pl-3.5 pr-1">
      <span className="inline-flex items-center gap-1 text-ios-footnote font-medium text-ios-green">
        <Check className="h-4 w-4" aria-hidden="true" />已复制链接
      </span>
      <button type="button" onClick={() => void copyShareLink()} className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-full bg-white px-3 text-ios-footnote font-medium text-black/75 transition-colors hover:text-ios-blue">
        <Copy className="h-3.5 w-3.5" aria-hidden="true" />复制
      </button>
      <button type="button" disabled={busy} onClick={() => void unshare()} className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-full bg-white px-3 text-ios-footnote font-medium text-black/60 transition-colors hover:text-ios-red disabled:opacity-50">
        <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />撤销
      </button>
    </div>
  ) : (
    <button type="button" className={cn(SOFT_BTN, "h-11 px-4")} disabled={busy || !review} onClick={() => void share()}>
      <Share2 className="h-4 w-4" aria-hidden="true" />分享
    </button>
  );

  /* ───── 单镜：整页换内容（不再在玻璃面上再盖一层玻璃） ───── */
  if (current) {
    const cmpVersion = compare ? current.versions.find((x) => x.version === compare) : undefined;
    return (
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          <div className="mx-auto max-w-3xl space-y-4">
            <div>
              <p className={`flex items-center gap-1.5 text-ios-subhead font-medium ${current.newVersionWaiting ? "text-ios-blue" : STATE_TONE[current.state]}`}>
                <span className={`h-2 w-2 rounded-full ${current.newVersionWaiting ? "bg-ios-blue" : STATE_DOT[current.state]}`} aria-hidden="true" />
                {current.newVersionWaiting ? "新版等你选" : STATE_LABEL[current.state]}
              </p>
              <p className="mt-1 text-ios-subhead leading-relaxed text-black/65">{toSimplified(current.summary)}</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="pb-1.5 text-ios-footnote font-semibold text-black/45">当前采用</p>
                <MediaThumb url={current.adoptedUrl} mediaType={current.adoptedKind} className="aspect-[4/3] w-full rounded-[16px]" />
              </div>
              {cmpVersion ? (
                <div>
                  <p className="pb-1.5 text-ios-footnote font-semibold text-black/45">对照这一版{cmpVersion.stale ? "（旧稿）" : ""}</p>
                  <MediaThumb url={cmpVersion.url} mediaType={cmpVersion.kind} className="aspect-[4/3] w-full rounded-[16px]" />
                </div>
              ) : (
                <div className="flex aspect-[4/3] items-center justify-center rounded-[16px] bg-black/[0.04] px-3 text-center text-ios-footnote text-black/40">
                  点下面一版来对照
                </div>
              )}
            </div>
            <div>
              <p className="pb-2 text-ios-footnote font-semibold text-black/45">所有版本 · 点一版对照，再决定用不用</p>
              <div className="-mx-4 flex gap-2.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {current.versions.map((v, i) => (
                  <button
                    key={v.version}
                    type="button"
                    aria-pressed={compare === v.version}
                    className="w-28 shrink-0 cursor-pointer text-left focus:outline-none"
                    onClick={() => setCompare(v.adopted ? null : v.version)}
                  >
                    <MediaThumb url={v.url} mediaType={v.kind} className={cn("aspect-[4/3] w-full rounded-[12px]", compare === v.version && "ring-2 ring-ios-blue")} />
                    <span className="mt-1 block truncate text-ios-footnote text-black/60">{`第 ${i + 1} 版${v.adopted ? " · 当前" : ""}${v.stale ? " · 旧稿" : ""}`}</span>
                  </button>
                ))}
                {current.candidates.map((c, i) => (
                  <button
                    key={c.id}
                    type="button"
                    className="w-28 shrink-0 cursor-pointer text-left focus:outline-none"
                    onClick={() => {
                      if (!c.adopted) void adopt(current, { candidateId: c.id }, `已改用候选 ${i + 1}`);
                    }}
                  >
                    <MediaThumb url={c.url} mediaType="video" className="aspect-[4/3] w-full rounded-[12px]" />
                    <span className="mt-1 block truncate text-ios-footnote text-black/60">{`候选 ${i + 1}${c.adopted ? " · 当前" : " · 点用"}`}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="shrink-0 border-t border-black/[0.05] bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          <div className="mx-auto flex max-w-3xl flex-wrap gap-2">
            {compare ? (
              <button
                type="button"
                className={cn(BTN_PRIMARY_LG, "w-auto flex-1")}
                disabled={busy}
                onClick={() => {
                  const v = current.versions.find((x) => x.version === compare);
                  if (v) void adopt(current, { version: v.version }, "已改用这一版");
                }}
              >
                用这条
              </button>
            ) : null}
            <button type="button" className={BTN_SOFT_LG} onClick={() => prefillAndClose(`第 ${current.shotNumber} 镜（${toSimplified(current.summary)}）：`)}>
              带镜号去修改
            </button>
            {current.adoptedUrl ? (
              <a className={BTN_SOFT_LG} href={current.adoptedUrl} download target="_blank" rel="noreferrer">
                <Download className="h-4 w-4" aria-hidden="true" />下载这一镜
              </a>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  /* ───── 作品总览 ───── */
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        <div className="mx-auto max-w-4xl space-y-4">
          <StatusLine loading={!review && !error} error={error} onRetry={() => void load()} />

          {review ? (
            <>
              <div className="space-y-1.5">
                <p className="text-ios-body font-semibold text-black/90">
                  {isEmptyCanvas ? "画布已保存，还没有拆分分镜" : toSimplified(review.summary.headline)}
                </p>
                <p className="text-ios-subhead leading-relaxed text-black/50">
                  {isEmptyCanvas
                    ? cachedStat && cachedStat.nodeCount > 0
                      ? `当前画布已有 ${cachedStat.nodeCount} 个节点，进入画布继续排布镜头，或带入对话让助理按场次拆镜。`
                      : "进入画布即可直接排布生成节点，或带入对话让助理按场次拆分分镜。"
                    : !hasMaster
                      ? master?.known === false
                        ? "暂时查不到整片状态"
                        : "镜头都满意后可对助理说「合成整片」"
                      : null}
                  {review.continuity.cardCount > 0 || review.continuity.narrationVoice
                    ? ` 已留存 ${review.continuity.cardCount} 张角色/场景卡${review.continuity.narrationVoice ? ` · 旁白音色 ${review.continuity.narrationVoice}` : ""}，续拍会沿用。`
                    : ""}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1.5">
                  <button type="button" className={cn(PRIMARY_BTN, "h-11 px-5")} onClick={() => void openInCanvas()}>
                    在画布中打开
                  </button>
                  {isEmptyCanvas ? (
                    <button type="button" className={cn(SOFT_BTN, "h-11 px-4")} onClick={() => bringIntoChat(refFromProject({ id: projectId, title: displayTitle }))}>
                      带入对话继续编排
                    </button>
                  ) : (
                    <>
                      {review.summary.nextAction ? (
                        <button type="button" className={cn(SOFT_BTN, "h-11 px-4")} onClick={() => prefillAndClose(review.summary.nextAction!.label)}>
                          {review.summary.nextAction.label}
                        </button>
                      ) : null}
                      {shareControl}
                    </>
                  )}
                </div>
              </div>

              {live && live.projectId === projectId ? (
                <section aria-label="制作进度" className="space-y-2">
                  <p className="px-0.5 text-ios-subhead font-semibold text-black/45">制作进度</p>
                  {live.renderCreationFlow()}
                </section>
              ) : null}

              {isEmptyCanvas ? (
                <CanvasProjectPreview projectId={projectId} fallbackNodeCount={fallbackNodeCount} className="h-56 rounded-[20px]" />
              ) : null}

              {hasMaster && master?.latest ? (
                <section>
                  <div className="flex items-center justify-between gap-2 pb-2">
                    <p className="flex items-center gap-2 text-ios-subhead font-semibold text-black/45">
                      <span className="inline-block h-2 w-2 rounded-full bg-ios-green" aria-hidden="true" />
                      整片已导出{master.latest.durationSec ? ` · ${Math.round(master.latest.durationSec)} 秒` : ""}
                    </p>
                    <a className={cn(SOFT_BTN, "h-9 px-3.5")} href={master.latest.deliveryUrl} download target="_blank" rel="noreferrer">
                      <Download className="h-4 w-4" aria-hidden="true" />下载
                    </a>
                  </div>
                  <video src={master.latest.deliveryUrl} controls playsInline className="max-h-80 w-full rounded-[18px] bg-black object-contain" />
                </section>
              ) : null}

              {shots.length > 0 ? (
                <section>
                  <SectionHeading count={shots.length}>镜头墙</SectionHeading>
                  {review.episodes.length > 1 ? (
                    <div className="pb-3">
                      <ChipRow label="分集">
                        {[
                          { id: "all", no: null as number | null, title: "全部" },
                          ...review.episodes.map((e) => ({ id: e.id, no: e.episodeNo as number | null, title: `第 ${e.episodeNo} 集 ${e.ready}/${e.shots}` })),
                        ].map((e) => (
                          <FilterChipLg key={e.id} active={episode === e.no} onClick={() => setEpisode(e.no)}>{e.title}</FilterChipLg>
                        ))}
                      </ChipRow>
                    </div>
                  ) : null}
                  <div className="grid grid-cols-2 gap-x-2.5 gap-y-4 sm:grid-cols-3 sm:gap-x-3">
                    {shots.map((sh) => (
                      <button
                        key={sh.nodeId}
                        type="button"
                        className="group cursor-pointer text-left focus:outline-none"
                        onClick={() => {
                          setOpenShot(sh.nodeId);
                          setCompare(null);
                        }}
                      >
                        <MediaThumb url={sh.adoptedUrl} mediaType={sh.adoptedKind} className="aspect-[4/3] w-full rounded-[16px] transition-transform group-active:scale-[0.985] group-focus-visible:ring-2 group-focus-visible:ring-ring/40" />
                        <p className="mt-1.5 text-ios-subhead font-medium text-black/85">{`${sh.episodeNo ? `第${sh.episodeNo}集 ` : ""}第 ${sh.shotNumber} 镜`}</p>
                        <p className={`flex items-center gap-1.5 text-ios-footnote ${sh.newVersionWaiting ? "text-ios-blue" : STATE_TONE[sh.state]}`}>
                          <span className={`h-2 w-2 shrink-0 rounded-full ${sh.newVersionWaiting ? "bg-ios-blue" : STATE_DOT[sh.state]}`} aria-hidden="true" />
                          <span className="truncate">
                            {sh.newVersionWaiting ? "新版等你选" : STATE_LABEL[sh.state]}
                            {sh.versions.length > 1 ? ` · ${sh.versions.length} 版` : ""}
                          </span>
                        </p>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
