import { requireActor, requireOwner } from "@/src/saas/context";
import {
  createCompany,
  companyOverview,
  updateCompanyProfile,
} from "@/src/saas/company";
import { apiError, assertSameOrigin, json, readJson } from "@/src/saas/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    return json(await companyOverview(await requireActor(request)));
  } catch (error) {
    return apiError(error);
  }
}
export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    return json(
      await updateCompanyProfile(
        await requireOwner(request),
        await readJson(request),
      ),
    );
  } catch (error) {
    return apiError(error);
  }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireOwner(request);
    return json(
      { company: await createCompany(actor, await readJson(request)) },
      201,
    );
  } catch (error) {
    return apiError(error);
  }
}
