import { ok as compactOk, fail as compactFail } from "./client"

/** Library receipts remain lossless; native read can inspect them a page of lines at a time. */
function readableReceipt<T extends { output: string }>(receipt: T): T {
  const payload = JSON.parse(receipt.output) as Record<string, unknown>
  const arrays: Array<{ path: string; returned_count: number }> = []
  const longStrings: Array<{ path: string; utf16_length: number; chunks: string[] }> = []
  const pointer = (part: string) => part.replace(/~/g, "~0").replace(/\//g, "~1")
  const visit = (value: unknown, path: string) => {
    if (typeof value === "string" && JSON.stringify(value).length > 1200) {
      const chunks: string[] = []
      let chunk = "", encodedLength = 0
      for (const character of value) {
        const length = JSON.stringify(character).length - 2
        if (encodedLength + length > 1000) { chunks.push(chunk); chunk = ""; encodedLength = 0 }
        chunk += character
        encodedLength += length
      }
      if (chunk) chunks.push(chunk)
      longStrings.push({ path, utf16_length: value.length, chunks })
    } else if (Array.isArray(value)) {
      arrays.push({ path, returned_count: value.length })
      value.forEach((item, index) => visit(item, `${path}/${index}`))
    } else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) visit(item, `${path}/${pointer(key)}`)
    }
  }
  visit(payload, "")
  const availableKey = (base: string) => {
    let key = base
    while (Object.prototype.hasOwnProperty.call(payload, key)) key += "_"
    return key
  }
  const outputKey = availableKey("_library_output")
  const chunksKey = availableKey("_library_long_strings")
  const result = payload.result && typeof payload.result === "object" ? payload.result as Record<string, unknown> : payload
  const sourceTotal = typeof result.total === "number" && Number.isFinite(result.total) ? result.total : null
  return {
    ...receipt,
    output: JSON.stringify({
      [outputKey]: {
        format: "pretty_json",
        serialization_truncated: false,
        returned_arrays: arrays,
        source_total: sourceTotal,
        long_string_count: longStrings.length,
        long_string_chunks_field: longStrings.length ? chunksKey : null,
        note: "returned_count仅为对应返回数组长度；source_total为null表示源未提供总数。大回执请用read按行分段读取。原字段完整保留；超长字符串另附按序拼接可无损恢复的chunks。源分页游标与hasMore以原字段为准。",
      },
      ...payload,
      ...(longStrings.length ? { [chunksKey]: longStrings } : {}),
    }, null, 2),
  }
}

export function ok(...args: Parameters<typeof compactOk>): ReturnType<typeof compactOk> {
  return readableReceipt(compactOk(...args))
}

export function fail(...args: Parameters<typeof compactFail>): ReturnType<typeof compactFail> {
  return readableReceipt(compactFail(...args))
}
