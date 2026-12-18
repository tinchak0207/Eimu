import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

// 前端与网关各持一份 core.ts（网关部署树不含 src/）。逐字节一致，改一处必须同步另一处。
test("src/lib/timeline/core.ts 与 services/gateway/timeline-v2/core.ts 逐字节一致", () => {
  const root = resolve(__dirname, "../../..")
  const a = readFileSync(resolve(root, "src/lib/timeline/core.ts"), "utf8")
  const b = readFileSync(resolve(root, "services/gateway/timeline-v2/core.ts"), "utf8")
  assert.equal(a, b, "两份 core.ts 已分叉：cp src/lib/timeline/core.ts services/gateway/timeline-v2/core.ts")
})

test("core.ts 不得有相对路径 import（两处解析规则不同）", () => {
  const a = readFileSync(resolve(__dirname, "core.ts"), "utf8")
  assert.ok(!/from\s+["']\.{1,2}\//.test(a))
})

test("compile.ts 与网关副本一致（仅 core 的 import 后缀不同）", () => {
  const root = resolve(__dirname, "../../..")
  const a = readFileSync(resolve(root, "src/lib/timeline/compile.ts"), "utf8").replace('from "./core"', 'from "./core.ts"')
  const b = readFileSync(resolve(root, "services/gateway/timeline-v2/compile.ts"), "utf8")
  assert.equal(a, b, "两份 compile.ts 已分叉：sed 's|from \"./core\"|from \"./core.ts\"|' src/lib/timeline/compile.ts > services/gateway/timeline-v2/compile.ts")
})
