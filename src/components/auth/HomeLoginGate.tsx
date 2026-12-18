"use client";

import { useCallback, useEffect, useState } from "react";
import { PromoLoginPopover } from "@/components/promo/PromoLoginPopover";
import {
  OPEN_LOGIN_EVENT,
  shouldInterceptClick,
  type OpenLoginDetail,
} from "@/components/auth/login-gate";

interface HomeLoginGateProps {
  isLoggedIn: boolean;
  /** 登入态水合中：此时不拦（已登入的人不能被误弹）。 */
  authLoading: boolean;
  /** 关掉小窗＝放弃登入：上层要清掉待送的那句话。 */
  onDismiss?: () => void;
}

/**
 * 主页登入闸（issue #5）：
 * ①未登入时，捕获阶段拦下除「输入」以外的一切按钮点击，改弹登入小窗；
 * ②任何地方可经 `requestLogin()` 事件呼出同一个小窗（宣传片右上「登录」、送出被挡）。
 * 小窗复用 PromoLoginPopover（GitHub／微信两条现成链路），居中模态、z 在宣传片(120)之上。
 * 已注册但 cookie／localStorage 丢了的人，从这里（或导航栏、宣传片右上角）找回登入态。
 */
export function HomeLoginGate({ isLoggedIn, authLoading, onDismiss }: HomeLoginGateProps) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  const close = useCallback(() => {
    setOpen(false);
    onDismiss?.();
  }, [onDismiss]);

  // 登入态翻真：小窗自动收掉。
  useEffect(() => {
    if (isLoggedIn) setOpen(false);
  }, [isLoggedIn]);

  // 呼出事件。
  useEffect(() => {
    const onOpen = (event: Event) => {
      if (isLoggedIn) return;
      const detail = (event as CustomEvent<OpenLoginDetail>).detail;
      setPending(Boolean(detail?.pending));
      setOpen(true);
    };
    window.addEventListener(OPEN_LOGIN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_LOGIN_EVENT, onOpen);
  }, [isLoggedIn]);

  // 未登入：拦按钮点击。
  useEffect(() => {
    if (isLoggedIn || authLoading) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target || typeof target.closest !== "function") return;
      if (!shouldInterceptClick(target)) return;
      event.preventDefault();
      event.stopPropagation();
      setPending(false);
      setOpen(true);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [isLoggedIn, authLoading]);

  // Esc 关闭（捕获阶段拦住，免得同时关掉底下的宣传片浮层）。
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, close]);

  if (!open || isLoggedIn) return null;

  return (
    <div
      data-auth-allow="login-dialog"
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/35 px-4 backdrop-blur-[2px] animate-in fade-in duration-150"
      onClick={close}
    >
      <PromoLoginPopover
        onDismiss={close}
        variant="modal"
        title={pending ? undefined : "登录 Eimu"}
        description={
          pending
            ? undefined
            : "登录后继续。已注册过的话，用之前的 GitHub 或微信账号登录，作品和余额都在。"
        }
        dismissLabel="再看看"
      />
    </div>
  );
}
