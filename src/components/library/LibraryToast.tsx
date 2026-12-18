"use client";

// 资料库反馈条：全站唯一，面板收起后依旧能看到「已带入 / 已分叉 / 失败」的结果。
import { createPortal } from "react-dom";
import { useLibraryState } from "@/hooks/use-library";

export function LibraryToast() {
  const { toast } = useLibraryState();
  if (!toast || typeof document === "undefined") return null;
  return createPortal(
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-[120] flex justify-center px-4">
      <div className="max-w-[90vw] rounded-full bg-[#2d3142]/[0.92] px-4 py-2 text-ios-footnote text-white shadow-[0_12px_32px_rgba(0,0,0,0.14)] backdrop-blur-md">{toast.text}</div>
    </div>,
    document.body,
  );
}
