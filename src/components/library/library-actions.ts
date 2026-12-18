// 资料库各面板共用的「带入对话」动作（PRD §3.1-C、§3.3）。
import type { AgentAssetRefPayload } from "@/lib/library/asset-ref";
import { ensureFlySourceTracking, flyIntoChat } from "@/lib/library/asset-drag";
import {
  addLibraryRef,
  closeLibrary,
  getLibraryBridge,
  getLibraryState,
  showLibraryToast,
} from "@/lib/library/library-store";

/** 带入当前对话：挂成超级附件胶囊，不清空现有草稿。 */
export function bringIntoChat(ref: AgentAssetRefPayload): void {
  ensureFlySourceTracking();
  const before = getLibraryState().refs.length;
  addLibraryRef(ref);
  if (getLibraryState().refs.length > before) flyIntoChat(ref.refId);
  showLibraryToast(`已带入输入框 · ${ref.title}`);
  if (typeof window !== "undefined" && window.innerWidth < 768 && !getLibraryState().pickerMode) {
    closeLibrary();
  }
}

/** 以此开新对话：保留旧会话，左栏切出新空对话并挂上这件资产。 */
export async function startNewChatWith(ref: AgentAssetRefPayload): Promise<boolean> {
  const bridge = getLibraryBridge();
  if (!bridge) {
    showLibraryToast("对话还没准备好，稍后再试。");
    return false;
  }
  const ok = await bridge.startNewSession();
  if (!ok) {
    showLibraryToast("没能开新对话，原对话和附件原样保留。");
    return false;
  }
  addLibraryRef(ref);
  closeLibrary();
  return true;
}

/** 带镜号去修改：预填到输入框并收起面板。 */
export function prefillAndClose(text: string): void {
  getLibraryBridge()?.prefillDraft(text);
  closeLibrary();
}
