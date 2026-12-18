// 资料库全局状态（模块级外部 store，useSyncExternalStore 订阅）。
//
// 为什么不是 React context：触发钮在 Navbar（layout 层）、右侧玻璃面在 CanvasChatWorkstation、
// 超级附件胶囊在 Composer——三棵互不相交的子树，只有模块单例能一把串起来，
// 且账号归属规则（切账号立刻清空）收在一处（PRD §六-1）。
import {
  MAX_TURN_ATTACHMENTS,
  setRefContextMode,
  toggleRef as toggleRefPure,
  type AgentAssetRefPayload,
  type AssetContextMode,
} from "./asset-ref";

export type LibraryTab = "asset" | "inspire" | "history" | "chat";

export interface LibraryState {
  /** 工作站态（助理面）才有资料库；其余页面不出现触发钮。 */
  available: boolean;
  /** 当前账号；null＝未登录（口口口不渲染）。 */
  ownerId: number | null;
  activeTab: LibraryTab | null;
  openRevision: number;
  /** 选材借屏态：点卡＝挂入输入框附件区，而非打开详情。 */
  pickerMode: boolean;
  refs: AgentAssetRefPayload[];
  /** Composer 当前待发的本机附件数（与 refs 合计封顶 10）。 */
  localCount: number;
  /** 后台画布出了新产物、而用户正在看资料库（呼吸蓝点＋角落预览）。 */
  canvasPulse: { at: number; thumb?: string } | null;
  toast: { id: number; text: string } | null;
}

/** AgentChatSurface 注册的会话动作桥：面板里「接管继续聊／分叉」走它。 */
export interface LibraryBridge {
  getSessionId: () => string | null;
  switchSession: (sessionId: string) => Promise<boolean>;
  startNewSession: () => Promise<boolean>;
  prefillDraft: (text: string) => void;
}

export type LibraryCanvasOpener = (projectId: string) => Promise<boolean>;

const INITIAL: LibraryState = {
  available: false,
  ownerId: null,
  activeTab: null,
  openRevision: 0,
  pickerMode: false,
  refs: [],
  localCount: 0,
  canvasPulse: null,
  toast: null,
};

let state: LibraryState = INITIAL;
let bridge: LibraryBridge | null = null;
let canvasOpener: LibraryCanvasOpener | null = null;
let toastSeq = 0;
const listeners = new Set<() => void>();

function set(patch: Partial<LibraryState>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export const subscribeLibrary = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getLibraryState = (): LibraryState => state;
export const getLibraryServerState = (): LibraryState => INITIAL;

export function setLibraryAvailable(available: boolean): void {
  if (state.available === available) return;
  // 离开工作站＝收起面板与选材态，附件保留（草稿语义）。
  set(available ? { available } : { available, activeTab: null, pickerMode: false });
}

/** 账号变化：立刻清空面板、选材态、附件胶囊（禁止残留上一账号的任何缩略图）。 */
export function setLibraryOwner(ownerId: number | null): void {
  if (state.ownerId === ownerId) return;
  set({ ownerId, activeTab: null, pickerMode: false, refs: [], canvasPulse: null, toast: null });
}

export function openLibrary(tab: LibraryTab): void {
  if (state.ownerId === null || !state.available) return;
  set({ activeTab: tab, canvasPulse: null, openRevision: state.openRevision + 1 });
}
export function closeLibrary(): void {
  if (state.activeTab === null && !state.pickerMode) return;
  set({ activeTab: null, pickerMode: false });
}
/** 再点当前高亮＝收起；点别的＝直切（保持工作面开启）。 */
export function toggleLibrary(tab: LibraryTab): void {
  if (state.activeTab === tab) closeLibrary();
  else openLibrary(tab);
}
export function openPicker(tab: LibraryTab = "asset"): void {
  if (state.ownerId === null || !state.available) return;
  set({ activeTab: state.activeTab ?? tab, pickerMode: true, canvasPulse: null });
}
export function finishPicker(): void {
  set({ pickerMode: false, activeTab: null });
}

export function showLibraryToast(text: string): void {
  const id = ++toastSeq;
  set({ toast: { id, text } });
  setTimeout(() => {
    if (state.toast?.id === id) set({ toast: null });
  }, 3200);
}

/** 点选切换一颗超级附件；超上限不加并温和提示。回传是否已满。 */
export function toggleLibraryRef(ref: AgentAssetRefPayload, localCount = 0): boolean {
  const budget = Math.max(0, MAX_TURN_ATTACHMENTS - Math.max(localCount, state.localCount));
  const r = toggleRefPure(state.refs, ref, budget);
  if (r.full) {
    showLibraryToast(`单轮最多带 ${MAX_TURN_ATTACHMENTS} 项，先取消几项再选。`);
    return true;
  }
  set({ refs: r.list });
  return false;
}
export function addLibraryRef(ref: AgentAssetRefPayload): void {
  if (state.refs.some((r) => r.refId === ref.refId)) return;
  if (state.refs.length + state.localCount >= MAX_TURN_ATTACHMENTS) {
    showLibraryToast(`单轮最多带 ${MAX_TURN_ATTACHMENTS} 项，先取消几项再选。`);
    return;
  }
  set({ refs: [...state.refs, ref] });
}
export function setLibraryLocalCount(n: number): void {
  if (state.localCount !== n) set({ localCount: n });
}
export function removeLibraryRef(refId: string): void {
  set({ refs: state.refs.filter((r) => r.refId !== refId) });
}
export function setLibraryRefMode(refId: string, mode: AssetContextMode): void {
  set({ refs: setRefContextMode(state.refs, refId, mode) });
}
export function clearLibraryRefs(): void {
  if (state.refs.length) set({ refs: [] });
}

/** Composer 发送：附件随消息出去，借屏的右侧面板自动退场回画布（PRD §2.2-2）。 */
export function notifyLibraryUserSend(): void {
  set({ refs: [], ...(state.pickerMode ? { pickerMode: false, activeTab: null } : {}) });
}

/** 后台画布出了新产物：只在用户正看资料库时亮点（严禁强制切屏）。 */
export function pulseLibraryCanvas(thumb?: string): void {
  if (state.activeTab === null) return;
  set({ canvasPulse: { at: Date.now(), ...(thumb ? { thumb } : {}) } });
}
export function dismissLibraryPulse(): void {
  if (state.canvasPulse) set({ canvasPulse: null });
}

export function registerLibraryBridge(next: LibraryBridge | null): void {
  bridge = next;
}
export function getLibraryBridge(): LibraryBridge | null {
  return bridge;
}

export function registerLibraryCanvasOpener(fn: LibraryCanvasOpener | null): void {
  canvasOpener = fn;
}

export async function openLibraryCanvasProject(projectId: string): Promise<boolean> {
  if (!canvasOpener) return false;
  return canvasOpener(projectId);
}
