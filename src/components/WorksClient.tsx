"use client";

// 「我的作品」网页版：与小程序 pages/project/index 同一组接口、同一套话术。
// 做完了没有 → 整片 → 镜头墙 → 点一镜对照新旧 → 用这条（只动这一镜）→ 说一句改这镜（带镜号去助理）。
import Link from "next/link";
import { announceLibraryReady, captureLibraryReadiness, LIBRARY_ACTION_EVENT } from "@/lib/library/client-actions";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Check, Copy, Download, Layers, Loader2, Share2, Undo2 } from "lucide-react";
import { WorksTabs } from "@/components/WorksTabs";
import {
  adoptVersion,
  fetchMaster,
  fetchProjects,
  fetchReview,
  fetchShared,
  forkShared,
  importScript,
  isSignedIn,
  publishShare,
  revokeShare,
  stashAgentDraft,
  type MasterReceipt,
  type ProjectReview,
  type ProjectSummaryRow,
  type SharedView,
} from "@/lib/canvas/review-client";
import { toSimplified } from "@/lib/traditional-to-simplified";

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

function SpecularEdge() {
  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 h-px rounded-t-[inherit] bg-gradient-to-r from-transparent via-white to-transparent opacity-80"
      aria-hidden="true"
    />
  );
}

function Thumb({
  url,
  kind,
  className = "aspect-[4/3]",
}: {
  url?: string;
  kind?: "image" | "video";
  className?: string;
}) {
  if (!url) {
    return (
      <div
        className={`flex w-full items-center justify-center rounded-[14px] bg-[rgba(120,120,128,0.06)] text-ios-footnote text-foreground/40 ${className}`}
      >
        暂无
      </div>
    );
  }
  if (kind === "video") {
    return (
      <video
        src={url}
        muted
        playsInline
        preload="metadata"
        controls
        className={`w-full rounded-[14px] bg-black object-cover ${className}`}
      />
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      className={`w-full rounded-[14px] bg-[rgba(120,120,128,0.06)] object-cover ${className}`}
    />
  );
}

const btnPrimary =
  "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-[#2d3142] px-5 py-3 text-sm font-medium text-white shadow-[0_18px_36px_rgba(45,49,66,0.12)] transition-all duration-200 hover:-translate-y-[1px] hover:bg-[#272b39] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-[#bcc2ca] disabled:shadow-none disabled:hover:translate-y-0";
const btnSoft =
  "inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[rgba(120,120,128,0.08)] px-4 py-2 text-sm font-medium text-foreground/80 transition-colors hover:bg-[rgba(120,120,128,0.14)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50";

export function WorksClient() {
  const router = useRouter();
  const params = useSearchParams();
  const sharedId = params.get("share") ?? "";
  const openId = params.get("open") ?? "";
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [projects, setProjects] = useState<ProjectSummaryRow[]>([]);
  const [review, setReview] = useState<ProjectReview | null>(null);
  const [master, setMaster] = useState<MasterReceipt | null>(null);
  const [shared, setShared] = useState<SharedView | null>(null);
  const [myShareId, setMyShareId] = useState("");
  const [episode, setEpisode] = useState<number | null>(null);
  const [openShot, setOpenShot] = useState<string | null>(null);
  const [compare, setCompare] = useState<string | null>(null);
  const [script, setScript] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const flash = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast(""), 3200);
  }, []);

  const openProject = useCallback(async (id: string) => {
    const readiness = captureLibraryReadiness("open_project", { projectId: id });
    setError("");
    setMyShareId("");
    try {
      const [r, m] = await Promise.all([fetchReview(id), fetchMaster(id)]);
      setReview(r);
      setMaster(m);
      requestAnimationFrame(() => announceLibraryReady("open_project", { ...readiness, projectId: id }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "读取作品失败");
    }
  }, []);

  useEffect(() => {
    setSignedIn(isSignedIn());
    setReady(true);
    setError("");
    if (sharedId) {
      fetchShared(sharedId)
        .then(setShared)
        .catch(() => setError("这个分享不存在或已被撤销"));
      return;
    }
    if (!isSignedIn()) return;
    if (openId) {
      void openProject(openId);
      return;
    }
    fetchProjects()
      .then((list) => setProjects(list))
      .catch((e) => setError(e instanceof Error ? e.message : "读取作品失败"));
  }, [sharedId, openId, openProject]);

  const shots = (review?.shots ?? []).filter((s) => episode === null || s.episodeNo === episode);
  const current = review?.shots.find((s) => s.nodeId === openShot) ?? null;
  useEffect(() => {
    const listener = (event: Event) => {
      const value = (event as CustomEvent).detail;
      const projectId = review?.projectId;
      if (projectId && value.action === "open_project" && value.params.projectId === projectId) { const token = captureLibraryReadiness("open_project", { projectId }); requestAnimationFrame(() => announceLibraryReady("open_project", { ...token, projectId })); }
    };
    window.addEventListener(LIBRARY_ACTION_EVENT, listener);
    return () => window.removeEventListener(LIBRARY_ACTION_EVENT, listener);
  }, [review?.projectId]);

  async function adopt(shot: Shot, pick: { version?: string; candidateId?: string }, label: string) {
    if (!review || busy) return;
    setBusy(true);
    try {
      setReview(await adoptVersion(review.projectId, shot.nodeId, pick));
      flash(`${label}，其余镜头、台词、配乐没有动`);
      setCompare(null);
    } catch (e) {
      flash(e instanceof Error ? e.message : "没有改成，原样保留");
    } finally {
      setBusy(false);
    }
  }

  function sayAbout(text: string) {
    stashAgentDraft(text);
    router.push("/?agent=1");
  }

  async function doImport() {
    if (!script.trim() || busy) return;
    setBusy(true);
    try {
      const r = await importScript(script);
      setScript("");
      if (r.sampleDraft) stashAgentDraft(r.sampleDraft);
      flash(r.policy === "finished" ? `已按原文切成 ${r.shotCount} 镜，台词一字不改` : `已建好项目（${r.shotCount} 镜）`);
      await openProject(r.projectId);
    } catch (e) {
      flash(e instanceof Error ? e.message : "导入失败，没有创建任何东西");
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
      flash("已发布这一刻的版本，链接已复制；之后你再改，不影响已发布的这份");
    } catch (e) {
      flash(e instanceof Error ? e.message : "发布失败");
    } finally {
      setBusy(false);
    }
  }

  async function copyShareLink() {
    if (!myShareId) return;
    try {
      await navigator.clipboard?.writeText(`${location.origin}/works?share=${myShareId}`);
      flash("已复制分享链接");
    } catch {
      flash("未能写入剪贴板，请手动复制地址栏链接");
    }
  }

  async function unshare() {
    if (!myShareId || busy) return;
    setBusy(true);
    try {
      await revokeShare(myShareId);
      setMyShareId("");
      flash("已撤销，对方再打开会看到「已撤销」");
    } catch (e) {
      flash(e instanceof Error ? e.message : "撤销失败");
    } finally {
      setBusy(false);
    }
  }

  async function copyShared() {
    if (!sharedId || busy) return;
    if (!isSignedIn()) {
      flash("先登录，再复制成你的项目");
      return;
    }
    setBusy(true);
    try {
      const id = await forkShared(sharedId);
      router.push(`/works?open=${encodeURIComponent(id)}`);
    } catch (e) {
      flash(e instanceof Error ? e.message : "复制失败，没有创建任何东西");
    } finally {
      setBusy(false);
    }
  }

  if (!ready) return <div className="min-h-screen" />;

  return (
    <main className="mx-auto min-h-screen w-full max-w-5xl px-4 pb-28 pt-8 sm:px-6">
      {sharedId ? null : <WorksTabs active="works" />}

      {sharedId ? (
        <section className="lg-card relative overflow-hidden rounded-[2rem] p-6 sm:p-8">
          <SpecularEdge />
          {!shared && !error ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-[#6e7886]">
              <Loader2 className="h-4 w-4 animate-spin text-ios-blue" aria-hidden="true" />
              正在加载分享作品…
            </div>
          ) : error ? (
            <div className="py-14 text-center">
              <p className="text-[15px] font-medium text-ios-red">{error}</p>
              <p className="mt-1.5 text-sm text-[#6e7886]">链接可能已过期，或原作者已撤销这次分享。</p>
              <Link href="/" className={`${btnSoft} mt-5`}>
                回到首页
              </Link>
            </div>
          ) : shared ? (
            <>
              <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1">
                  <span className="inline-flex items-center rounded-full bg-[rgba(120,120,128,0.08)] px-3.5 py-1.5 text-ios-footnote font-medium text-[#6e7886]">
                    只读分享 · 可复制为你的项目
                  </span>
                  <h1 className="mt-3 text-ios-title1 font-semibold tracking-[-0.025em] text-foreground">
                    {toSimplified(shared.title) || "分享的作品"}
                  </h1>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#6e7886]">
                    {toSimplified(shared.summary) || "这是作者发布的当前版本，你可以复制为自己的项目继续编排。"}
                  </p>
                </div>
                <div className="shrink-0 sm:pt-1">
                  <button
                    type="button"
                    className={btnPrimary}
                    disabled={busy}
                    onClick={() => void copyShared()}
                  >
                    {busy ? "复制中…" : "复制成我的项目，接着做"}
                  </button>
                </div>
              </div>

              {shared.shots.length === 0 ? (
                <div className="lg-float relative mt-6 overflow-hidden rounded-[1.5rem] px-6 py-10 text-center">
                  <SpecularEdge />
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[rgba(120,120,128,0.08)] text-foreground/45">
                    <Layers className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
                  </div>
                  <p className="mt-3 text-[15px] font-semibold text-foreground">该画布暂无分镜</p>
                  <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-[#6e7886]">
                    作者分享了这份作品画布，当前还没有拆出分镜镜头。你可以点击上方「复制成我的项目，接着做」，在自己的画布或对话里继续编排与出图。
                  </p>
                </div>
              ) : (
                <div className="mt-6 grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
                  {shared.shots.map((s) => (
                    <div
                      key={`${s.episodeNo ?? 0}-${s.shotNumber}`}
                      className="lg-float relative overflow-hidden rounded-[1.35rem] p-2.5"
                    >
                      <SpecularEdge />
                      <Thumb url={s.adoptedUrl} kind={s.adoptedKind} />
                      <p className="mt-2 px-1 text-[14px] font-semibold text-foreground">
                        {`${s.episodeNo ? `第${s.episodeNo}集 ` : ""}第 ${s.shotNumber} 镜`}
                      </p>
                      {s.summary ? (
                        <p className="mt-0.5 line-clamp-2 px-1 text-ios-footnote leading-snug text-[#6e7886]">
                          {toSimplified(s.summary)}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </section>
      ) : !signedIn ? (
        <section className="lg-card relative overflow-hidden rounded-[2rem] px-6 py-16 text-center">
          <SpecularEdge />
          <p className="text-[15px] font-medium text-foreground">登录后查看你的作品</p>
          <p className="mt-1.5 text-sm text-[#6e7886]">回到首页完成登录后，即可管理画布分镜、对比镜头版本与发布分享。</p>
          <Link href="/" className={`${btnPrimary} mt-5`}>
            回首页登录
          </Link>
        </section>
      ) : !review ? (
        <section className="space-y-5">
          {error ? (
            <div className="lg-tint-red rounded-[1.25rem] px-4 py-3 text-sm font-medium text-ios-red">
              {error}
            </div>
          ) : null}

          <div className="flex items-baseline justify-between gap-3">
            <h1 className="text-ios-title1 font-semibold tracking-[-0.025em] text-foreground">
              我的作品
            </h1>
          </div>

          <div className="lg-card relative overflow-hidden rounded-[2rem] p-6">
            <SpecularEdge />
            <p className="text-[15px] font-semibold text-foreground">已有剧本？直接导入</p>
            <p className="mt-1 text-ios-footnote text-[#6e7886]">
              按原文切镜，台词不改；导入不花钱。之后可先只试第 1 镜的风格。
            </p>
            <textarea
              value={script}
              onChange={(e) => setScript(e.target.value)}
              maxLength={20000}
              rows={5}
              placeholder={"场1 天台 黄昏\n她：你来晚了。"}
              className="mt-3 w-full rounded-[1.25rem] border border-black/[0.08] bg-white/75 px-4 py-3 text-sm text-foreground placeholder:text-foreground/40 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-ring/40"
            />
            <button
              type="button"
              className={`${script.trim() ? btnPrimary : btnSoft} mt-3`}
              disabled={!script.trim() || busy}
              onClick={() => void doImport()}
            >
              {busy ? "导入中…" : "导入剧本"}
            </button>
          </div>

          {projects.length === 0 && !error ? (
            <div className="lg-float relative overflow-hidden rounded-[1.5rem] px-6 py-10 text-center">
              <SpecularEdge />
              <p className="text-sm text-[#6e7886]">
                还没有作品。回到对话说出想拍的片子，做出来后会出现在这里。
              </p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="lg-card relative cursor-pointer overflow-hidden rounded-[1.5rem] px-5 py-4 text-left transition-all duration-200 hover:-translate-y-[1px]"
                  onClick={() => void openProject(p.id)}
                >
                  <SpecularEdge />
                  <p className="truncate text-[15px] font-semibold text-foreground">
                    {toSimplified(p.title) || "未命名作品"}
                  </p>
                  <p className="mt-1 text-ios-footnote text-[#6e7886]">{p.nodeCount} 个节点</p>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="space-y-4">
          {error ? (
            <div className="lg-tint-red rounded-[1.25rem] px-4 py-3 text-sm font-medium text-ios-red">
              {error}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                className={btnSoft}
                onClick={() => {
                  setReview(null);
                  setMaster(null);
                  setEpisode(null);
                  setMyShareId("");
                  void fetchProjects().then(setProjects).catch(() => undefined);
                }}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                全部作品
              </button>
              <h1 className="min-w-0 truncate text-ios-title2 font-semibold tracking-[-0.02em] text-foreground">
                {toSimplified(review.title) || "未命名作品"}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {myShareId ? (
                <div className="flex items-center gap-1.5 rounded-full bg-[rgba(52,199,89,0.12)] py-1.5 pl-3 pr-1.5">
                  <span className="inline-flex items-center gap-1 text-ios-footnote font-medium text-ios-green">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    已复制分享链接
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyShareLink()}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/85 px-2.5 text-ios-footnote font-medium text-foreground/80 transition-colors hover:bg-white"
                  >
                    <Copy className="h-3 w-3" aria-hidden="true" />
                    复制
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void unshare()}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/85 px-2.5 text-ios-footnote font-medium text-foreground/65 transition-colors hover:bg-white hover:text-ios-red disabled:opacity-50"
                  >
                    <Undo2 className="h-3 w-3" aria-hidden="true" />
                    撤销
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className={btnSoft}
                  disabled={busy}
                  onClick={() => void share()}
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                  分享
                </button>
              )}
            </div>
          </div>

          <div className="lg-card relative overflow-hidden rounded-[2rem] p-6">
            <SpecularEdge />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[15px] font-medium text-foreground">
                {toSimplified(review.summary.headline)}
              </p>
              {review.summary.nextAction ? (
                <button
                  type="button"
                  className={btnPrimary}
                  onClick={() => sayAbout(review.summary.nextAction!.label)}
                >
                  {review.summary.nextAction.label}
                </button>
              ) : null}
            </div>
            {review.continuity.cardCount > 0 || review.continuity.narrationVoice ? (
              <p className="mt-2 text-ios-footnote text-[#6e7886]">
                已留存：{review.continuity.cardCount} 张角色/场景卡
                {review.continuity.narrationVoice ? ` · 旁白音色 ${review.continuity.narrationVoice}` : ""}
                ，接着做下一集会沿用
              </p>
            ) : null}
            {!(master?.hasCut && master.latest) ? (
              <p className="mt-2 text-ios-footnote text-[#6e7886]">
                {master?.known === false
                  ? "暂时查不到整片状态"
                  : "镜头都满意后可对助理说「合成整片」"}
              </p>
            ) : null}
          </div>

          {master?.hasCut && master.latest ? (
            <div className="lg-card relative overflow-hidden rounded-[2rem] p-6">
              <SpecularEdge />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="inline-block h-2 w-2 rounded-full bg-ios-green" aria-hidden="true" />
                  <p className="text-[15px] font-semibold text-foreground">
                    整片已导出
                    {master.latest.durationSec ? ` · ${Math.round(master.latest.durationSec)} 秒` : ""}
                  </p>
                </div>
                <a
                  className={btnSoft}
                  href={master.latest.deliveryUrl}
                  download
                  target="_blank"
                  rel="noreferrer"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  下载整片
                </a>
              </div>
              <video
                src={master.latest.deliveryUrl}
                controls
                playsInline
                className="mt-4 max-h-80 w-full rounded-[16px] bg-black object-contain"
              />
            </div>
          ) : null}

          {review.episodes.length > 1 ? (
            <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {[
                { id: "all", no: null as number | null, title: "全部" },
                ...review.episodes.map((e) => ({
                  id: e.id,
                  no: e.episodeNo as number | null,
                  title: `第 ${e.episodeNo} 集 ${e.ready}/${e.shots}`,
                })),
              ].map((e) => (
                <button
                  key={e.id}
                  type="button"
                  className={`inline-flex min-h-9 shrink-0 cursor-pointer items-center rounded-full px-4 text-ios-footnote font-medium transition-colors ${
                    episode === e.no
                      ? "bg-[#2d3142] text-white shadow-[0_8px_20px_rgba(45,49,66,0.12)]"
                      : "bg-[rgba(120,120,128,0.08)] text-foreground/75 hover:bg-[rgba(120,120,128,0.14)]"
                  }`}
                  onClick={() => setEpisode(e.no)}
                >
                  {e.title}
                </button>
              ))}
            </div>
          ) : null}

          {shots.length > 0 ? (
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
              {shots.map((s) => (
                <button
                  key={s.nodeId}
                  type="button"
                  className="lg-float relative cursor-pointer overflow-hidden rounded-[1.35rem] p-2.5 text-left transition-all duration-200 hover:-translate-y-[1px]"
                  onClick={() => {
                    setOpenShot(s.nodeId);
                    setCompare(null);
                  }}
                >
                  <SpecularEdge />
                  <Thumb url={s.adoptedUrl} kind={s.adoptedKind} />
                  <p className="mt-2 px-1 text-[14px] font-semibold text-foreground">
                    {`${s.episodeNo ? `第${s.episodeNo}集 ` : ""}第 ${s.shotNumber} 镜`}
                  </p>
                  <p className={`mt-0.5 flex items-center gap-1.5 px-1 text-ios-footnote ${STATE_TONE[s.state]}`}>
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${s.newVersionWaiting ? "bg-ios-blue" : STATE_DOT[s.state]}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {s.newVersionWaiting ? "新版等你选" : STATE_LABEL[s.state]}
                      {s.versions.length > 1 ? ` · ${s.versions.length} 版` : ""}
                    </span>
                  </p>
                </button>
              ))}
            </div>
          ) : null}
        </section>
      )}

      {current ? (
        <div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-black/25 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setOpenShot(null)}
        >
          <div
            className="lg-sheet animate-lg-appear relative max-h-[88dvh] w-full max-w-2xl overflow-y-auto rounded-t-[2rem] p-6 sm:rounded-[2rem]"
            onClick={(e) => e.stopPropagation()}
          >
            <SpecularEdge />
            <h2 className="text-lg font-semibold text-foreground">
              {`第 ${current.shotNumber} 镜`}
              <span className={`ml-2.5 inline-flex items-center gap-1.5 text-sm font-medium ${STATE_TONE[current.state]}`}>
                <span
                  className={`h-2 w-2 rounded-full ${current.newVersionWaiting ? "bg-ios-blue" : STATE_DOT[current.state]}`}
                  aria-hidden="true"
                />
                {current.newVersionWaiting ? "新版等你选" : STATE_LABEL[current.state]}
              </span>
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#6e7886]">
              {toSimplified(current.summary)}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <p className="pb-1.5 text-ios-footnote text-[#6e7886]">当前采用</p>
                <Thumb url={current.adoptedUrl} kind={current.adoptedKind} className="h-40" />
              </div>
              {compare ? (
                (() => {
                  const v = current.versions.find((x) => x.version === compare);
                  return (
                    <div>
                      <p className="pb-1.5 text-ios-footnote text-[#6e7886]">
                        对照这一版{v?.stale ? "（旧稿）" : ""}
                      </p>
                      <Thumb url={v?.url} kind={v?.kind} className="h-40" />
                    </div>
                  );
                })()
              ) : (
                <div className="flex items-center justify-center rounded-[14px] border border-dashed border-black/[0.08] bg-[rgba(120,120,128,0.04)] text-ios-footnote text-[#6e7886]">
                  点下面一版来对照
                </div>
              )}
            </div>
            <p className="mt-5 text-ios-footnote font-medium text-[#6e7886]">
              所有版本（点一版对照，再决定用不用）
            </p>
            <div className="mt-2 flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {current.versions.map((v, i) => (
                <button
                  key={v.version}
                  type="button"
                  className={`w-28 shrink-0 cursor-pointer overflow-hidden rounded-[14px] border bg-white/65 p-1 text-left transition-all duration-200 ${
                    compare === v.version
                      ? "border-ios-blue ring-2 ring-ios-blue/40"
                      : "border-white/80 opacity-85 hover:opacity-100"
                  }`}
                  onClick={() => setCompare(v.adopted ? null : v.version)}
                >
                  <Thumb url={v.url} kind={v.kind} className="h-20 rounded-[10px]" />
                  <span className="block truncate px-1 pt-1.5 text-ios-footnote text-foreground/75">
                    {`第 ${i + 1} 版${v.adopted ? " · 当前" : ""}${v.stale ? " · 旧稿" : ""}`}
                  </span>
                </button>
              ))}
              {current.candidates.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  className="w-28 shrink-0 cursor-pointer overflow-hidden rounded-[14px] border border-white/80 bg-white/65 p-1 text-left transition-all duration-200 hover:bg-white/90"
                  onClick={() => {
                    if (!c.adopted) void adopt(current, { candidateId: c.id }, `已改用候选 ${i + 1}`);
                  }}
                >
                  <Thumb url={c.url} kind="video" className="h-20 rounded-[10px]" />
                  <span className="block truncate px-1 pt-1.5 text-ios-footnote text-foreground/75">
                    {`候选 ${i + 1}${c.adopted ? " · 当前" : "（点一下用这条）"}`}
                  </span>
                </button>
              ))}
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              {compare ? (
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={busy}
                  onClick={() => {
                    const v = current.versions.find((x) => x.version === compare);
                    if (v) void adopt(current, { version: v.version }, "已改用这一版");
                  }}
                >
                  用这条
                </button>
              ) : null}
              <button
                type="button"
                className={btnSoft}
                onClick={() => sayAbout(`第 ${current.shotNumber} 镜（${toSimplified(current.summary)}）：`)}
              >
                说一句改这镜
              </button>
              {current.adoptedUrl ? (
                <a className={btnSoft} href={current.adoptedUrl} download target="_blank" rel="noreferrer">
                  <Download className="h-4 w-4" aria-hidden="true" />
                  下载这一镜
                </a>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-4 bottom-8 z-[99] flex justify-center"
        >
          <div className="lg-sheet animate-lg-appear relative max-w-md overflow-hidden rounded-full px-5 py-2.5 text-center text-sm font-medium text-foreground">
            <SpecularEdge />
            {toast}
          </div>
        </div>
      ) : null}
    </main>
  );
}
