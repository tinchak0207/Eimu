import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shouldInterceptClick, type ClickTargetLike } from "./login-gate";

/** 造一个假元素：selectors 里列出它「closest 能命中」的选择器片段。 */
function el(opts: { actionable?: boolean; allowed?: boolean; href?: string }): ClickTargetLike {
  return {
    closest(selector: string) {
      if (selector.startsWith("button, a[href]")) {
        return opts.actionable
          ? { getAttribute: (n: string) => (n === "href" ? (opts.href ?? null) : null) }
          : null;
      }
      return opts.allowed ? {} : null;
    },
  };
}

test("未登入：普通按钮被拦", () => {
  assert.equal(shouldInterceptClick(el({ actionable: true })), true);
});

test("不是按钮的点击（空白、文字）不拦", () => {
  assert.equal(shouldInterceptClick(el({ actionable: false })), false);
  assert.equal(shouldInterceptClick(null), false);
});

test("放行名单（登入入口／送出钮／弹层／输入控件）不拦", () => {
  assert.equal(shouldInterceptClick(el({ actionable: true, allowed: true })), false);
});

test("指回首页的 logo 链接不拦；其他链接照拦", () => {
  assert.equal(shouldInterceptClick(el({ actionable: true, href: "/" })), false);
  assert.equal(shouldInterceptClick(el({ actionable: true, href: "/pricing" })), true);
});

test("接线：登入入口、送出钮带放行标记；宣传片右上有登录钮；主页挂了闸", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  assert.match(read("src/components/SplitLoginButton.tsx"), /data-auth-allow="login"/);
  assert.match(read("src/components/agent-chat/AgentComposer.tsx"), /data-auth-allow="send"/);
  const overlay = read("src/components/promo/PromoIntroOverlay.tsx");
  assert.match(overlay, /needsLogin && \(\s*<button[\s\S]*?requestLogin\(\)[\s\S]*?登录\s*<\/button>/);
  const home = read("src/components/ImagePlayground.tsx");
  assert.match(home, /<HomeLoginGate/);
  assert.match(home, /requestLogin\(\{ pending: Boolean\(stashed\) \}\)/);
});
