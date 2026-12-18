import assert from "node:assert/strict";
import { test } from "node:test";
import { toolActivityLabel } from "./AgentToolCard";

test("activity 排最前，完整或被截断的 JSON 都读得到", () => {
  assert.equal(toolActivityLabel('{"activity":"检查海报文字有没有错","path":"a.png"}'), "检查海报文字有没有错");
  assert.equal(toolActivityLabel('{"activity":"把三张图拼成一页","prompt":"很长很长…'), "把三张图拼成一页");
});
test("没写 activity 或写空 → undefined（回落到类型名）", () => {
  assert.equal(toolActivityLabel('{"path":"a.png"}'), undefined);
  assert.equal(toolActivityLabel('{"activity":"  "}'), undefined);
  assert.equal(toolActivityLabel(undefined), undefined);
});
