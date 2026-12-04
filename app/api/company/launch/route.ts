import { NextResponse } from "next/server";
import { requireOwner } from "@/src/saas/context";
import { apiError, assertSameOrigin } from "@/src/saas/http";
import { launchCompany } from "@/src/operations/company";
import { COOKIE, COOKIE_MAX_AGE, sessionToken } from "@/src/platform/auth";
import { COMPANY_COOKIE, companyScopeToken } from "@/src/operations/scope";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await launchCompany(await requireOwner(request));
    const response = NextResponse.json(
      { url: "/" },
      { headers: { "Cache-Control": "no-store" } },
    );
    const options = {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      path: "/",
      maxAge: COOKIE_MAX_AGE,
    };
    response.cookies.set(
      COMPANY_COOKIE,
      companyScopeToken(user.tenant_id),
      options,
    );
    response.cookies.set(COOKIE, sessionToken(user), options);
    return response;
  } catch (error) {
    return apiError(error);
  }
}
