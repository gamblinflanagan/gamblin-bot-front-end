import type { NextRequest } from "next/server";
import { proxyBackendRefresh } from "@/lib/backend";

export async function POST(request: NextRequest) {
  return proxyBackendRefresh(request);
}
