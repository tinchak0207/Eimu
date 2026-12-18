/**
 * 未登入访客的「点什么都先登入」闸（issue #5，2026-11-30 暴君裁定）：
 * 未登入状态下，主页除了「输入」，按任何按钮直接弹登入小窗。
 *
 * 判定抽成纯函式（只靠 closest 查询，不碰 window），node --test 可直接断言：
 * 谁被放行、谁被拦，任何一条守卫被拿掉测试必须变红。
 */

/** 打开登入小窗的全站事件名（宣传片结尾、送出被挡、任何按钮拦截都走它）。 */
export const OPEN_LOGIN_EVENT = "eimu:open-login";

export interface OpenLoginDetail {
  /** 有一句话已被存进待送格：小窗文案要告诉他「那句已经存好了」。 */
  pending?: boolean;
}

/** 呼叫登入小窗（任何元件、任何时机；由 HomeLoginGate 接住）。 */
export function requestLogin(detail: OpenLoginDetail = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenLoginDetail>(OPEN_LOGIN_EVENT, { detail }));
}

/** 只用到 closest 的最小元素形状，便于测试时造假物件。 */
export interface ClickTargetLike {
  closest(selector: string): unknown;
}

/** 「可点的行动」：按钮／链接／带 button·tab·menuitem 角色的东西。 */
const ACTIONABLE = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], summary';

/**
 * 放行名单（命中任一＝不拦）：
 * ①`[data-auth-allow]`：自带登入语义的入口（导航栏登入钮、送出钮——送出会先把
 *   那句话存起来再弹窗，不能被闸抢先吞掉）；
 * ②`[role="dialog"]`：已经开著的弹层（登入小窗本身、宣传片浮层）有自己的流程；
 * ③输入类控件：「除了输入」。
 */
const ALLOWED =
  '[data-auth-allow], [role="dialog"], input, textarea, select, [contenteditable="true"]';

/** 指回首页自身的链接（logo）：拦它只会让人困惑，放行。 */
function isHomeLink(actionable: unknown): boolean {
  const el = actionable as { getAttribute?: (name: string) => string | null } | null;
  const href = el?.getAttribute?.("href");
  return href === "/";
}

export function shouldInterceptClick(target: ClickTargetLike | null): boolean {
  if (!target) return false;
  const actionable = target.closest(ACTIONABLE);
  if (!actionable) return false;
  if (target.closest(ALLOWED)) return false;
  if (isHomeLink(actionable)) return false;
  return true;
}
