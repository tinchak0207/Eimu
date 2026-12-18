import { NextRequest, NextResponse } from "next/server";
import { guardBizApiKey } from "@/lib/generation-core/biz-openai-error";
import { getOrCreateTraceId, withTraceId } from "@/lib/request-trace";

type LibraryIdentity = { id: number; username: string };
const identities = new WeakMap<NextRequest, LibraryIdentity>();

/** Only exact, process-local request objects created below carry this identity. */
export function getVerifiedLibraryIdentity(req: NextRequest): LibraryIdentity | undefined {
  return identities.get(req);
}

export type LibraryRouteHandler = (req: NextRequest) => Promise<Response> | Response;
export type LibraryInvoke = (
  handler: LibraryRouteHandler,
  path: string,
  options?: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown },
) => Promise<Response>;

/** Authenticate once; reuse existing browser handlers without accepting identity headers. */
export async function withVerifiedLibraryRequest(
  req: NextRequest,
  action: (invoke: LibraryInvoke, caller: { userId: number }) => Promise<Response>,
): Promise<Response> {
  const traceId = getOrCreateTraceId(req);
  const auth = await guardBizApiKey(req, traceId);
  if (!auth.ok) return auth.response;
  let active = true;
  const invoke: LibraryInvoke = async (handler, path, options = {}) => {
    if (!active) throw new Error("Library request scope has ended");
    if (!path.startsWith("/api/") || path.startsWith("//") || /[\r\n]/.test(path)) {
      throw new Error("Invalid internal library path");
    }
    const delegated = new NextRequest(new URL(path, "http://library.internal"), {
      method: options.method ?? "GET",
      ...(options.body === undefined ? {} : {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(options.body),
      }),
    });
    identities.set(delegated, { id: auth.key.userId, username: "" });
    try {
      return await handler(delegated);
    } finally {
      identities.delete(delegated);
    }
  };
  try {
    return withTraceId(await action(invoke, { userId: auth.key.userId }), traceId);
  } catch {
    return withTraceId(NextResponse.json({ success: false, error: "资料库操作失败，请稍后重试", code: "library_operation_failed" }, { status: 500 }), traceId);
  } finally {
    active = false;
  }
}
