import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import type { PromptInputMode } from "@/components/PromptInput";

/** 卡片的四个面。第四个面 agent 与 edit / upscale 同级，见 PromptInput。 */
export type PlaygroundMode = PromptInputMode;

/** 查询交接独立订阅：客户端历史导航也能接住，静态首页只让这一空组件等待查询。 */
export function AgentQueryHandoff({ onApply }: { onApply: (params: URLSearchParams) => void }) {
  const searchParams = useSearchParams();
  const query = searchParams.toString();
  const consumedQuery = useRef<string | null>(null);
  useEffect(() => {
    if (consumedQuery.current === query) {
      consumedQuery.current = null;
      return;
    }
    const params = new URLSearchParams(query);
    onApply(params);
    if (params.get("agent") === "1") {
      // Prompt handoff is consumed once; the session remains a reloadable destination.
      const retained = new URLSearchParams();
      const session = params.get("session");
      if (session && /^[0-9a-f-]{36}$/i.test(session)) {
        retained.set("agent", "1");
        retained.set("session", session);
      }
      const suffix = retained.toString();
      const target = `${window.location.pathname}${suffix ? `?${suffix}` : ""}${window.location.hash}`;
      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== target) {
        consumedQuery.current = suffix;
        window.history.replaceState(window.history.state, "", target);
      }
    }
  }, [query, onApply]);
  return null;
}
