import { requirePlatformAdmin } from "@/src/saas/context";
import { platformReports, reportCsv } from "@/src/saas/admin";
import { apiError, json } from "@/src/saas/http";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    const csv = new URL(request.url).searchParams.get("format") === "csv";
    const report = await platformReports(request, csv);
    if (csv)
      return new Response(reportCsv(report), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="makth-report.csv"',
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    return json(report);
  } catch (error) {
    return apiError(error);
  }
}
