import { NextRequest, NextResponse } from "next/server";
import { query } from "@/src/saas/db";
import { COMPANY_COOKIE, companyScopeToken } from "@/src/operations/scope";
import { COOKIE, sessionTenant } from "@/src/platform/auth";
export const runtime = "nodejs";
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug))
    return new NextResponse("الرابط غير موجود", { status: 404 });
  const [company] = await query<{ id: string }>(
    "SELECT id FROM mk_companies WHERE slug=$1",
    [slug],
  );
  if (!company) return new NextResponse("الرابط غير موجود", { status: 404 });
  const response = new NextResponse(null, {
    status: 307,
    headers: { Location: "/" },
  });
  response.headers.set("Cache-Control", "no-store");
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 30 * 86400,
  };
  response.cookies.set(COMPANY_COOKIE, companyScopeToken(company.id), options);
  if (sessionTenant(request.cookies.get(COOKIE)?.value) !== company.id)
    response.cookies.set(COOKIE, "", { ...options, maxAge: 0 });
  return response;
}
