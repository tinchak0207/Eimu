import { NextRequest, NextResponse } from "next/server";
import { GET as readHistory } from "@/app/api/history/[id]/route";
import { normalizeHistoryEntry } from "@/lib/media/history-types";
import { prepareLibraryHistoryRerun } from "@/lib/library/history-rerun-plan";
export const runtime = "nodejs";
export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const response = await readHistory(req, context);
  if (!response.ok) return response;
  const entry = normalizeHistoryEntry((await response.json()).data, "server");
  if (!entry) return NextResponse.json({ success: false }, { status: 422 });
  const body = await req.json().catch(() => ({}));
  const overrides = Object.fromEntries(["prompt", "modelId", "imageSize"].filter((key) => typeof body[key] === "string").map((key) => [key, body[key]]));
  try { return NextResponse.json({ success: true, ...(await prepareLibraryHistoryRerun(entry, overrides, body.count ?? 1)) }); }
  catch (e) { return NextResponse.json({ success: false, error: e instanceof Error ? e.message : "配方不可重跑" }, { status: 422 }); }
}
