import { getAuth, recordMfaResponse } from "@/src/saas/auth";
import { apiError, assertSameOrigin } from "@/src/saas/http";
import { NextResponse } from "next/server";
import { revokeOperationalSession } from "@/src/operations/company";
import { COOKIE } from "@/src/platform/auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    return await getAuth().handler(request);
  } catch (error) {
    return apiError(error);
  }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const signingOut = new URL(request.url).pathname === "/api/auth/sign-out";
    if (signingOut) {
      const field = (request.headers.get("cookie") || "")
        .split(";")
        .map((s) => s.trim())
        .find((s) => s.startsWith(COOKIE + "="));
      await revokeOperationalSession(field?.slice(COOKIE.length + 1));
    }
    const response = await getAuth().handler(request);
    await recordMfaResponse(request, response);
    if (signingOut && response.ok) {
      const result = new NextResponse(response.body, {
        status: response.status,
        headers: response.headers,
      });
      result.cookies.set(COOKIE, "", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 0,
      });
      return result;
    }
    return response;
  } catch (error) {
    return apiError(error);
  }
}
