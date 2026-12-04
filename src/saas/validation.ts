import { ApiError } from "./http";

const RESERVED_SLUGS = new Set([
  "api",
  "admin",
  "platform",
  "account",
  "login",
  "signup",
  "makth",
  "billing",
  "guest",
  "www",
  "support",
]);
export function companyInput(body: Record<string, unknown>) {
  const name =
    typeof body.name === "string" ? body.name.trim().normalize("NFC") : "";
  const slug =
    typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
  if (
    name.length < 2 ||
    name.length > 120 ||
    /[\u0000-\u001f\u007f]/.test(name)
  )
    throw new ApiError(400, "invalid_name", "اسم الشركة من حرفين إلى 120 حرفًا");
  if (
    !/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/.test(slug) ||
    RESERVED_SLUGS.has(slug)
  )
    throw new ApiError(
      400,
      "invalid_slug",
      "رابط الشركة من 3 إلى 48 حرفًا إنجليزيًا أو رقمًا وشرطة",
    );
  return { name, slug };
}

export function reviewInput(body: Record<string, unknown>) {
  if (!["approve", "reject", "suspend"].includes(String(body.action)))
    throw new ApiError(400, "invalid_action", "الإجراء غير صحيح");
  if (
    body.trialDays !== undefined &&
    (!Number.isInteger(body.trialDays) ||
      Number(body.trialDays) < 0 ||
      Number(body.trialDays) > 90)
  )
    throw new ApiError(
      400,
      "invalid_trial",
      "مدة التجربة عدد صحيح من صفر إلى 90 يومًا",
    );
  return {
    action: body.action as "approve" | "reject" | "suspend",
    trialDays: body.trialDays as number | undefined,
  };
}

export function companyProfileInput(body: Record<string, unknown>) {
  const fields = [
    ["contactName", 120],
    ["contactPhone", 40],
    ["city", 100],
    ["activity", 120],
  ] as const;
  return Object.fromEntries(
    fields.map(([key, max]) => {
      const value =
        body[key] === undefined || body[key] === null
          ? ""
          : typeof body[key] === "string"
            ? body[key].trim().normalize("NFC")
            : null;
      if (
        value === null ||
        value.length > max ||
        /[\u0000-\u001f\u007f]/.test(value)
      )
        throw new ApiError(400, "invalid_profile", "بيانات التواصل غير صحيحة");
      if (key === "contactPhone" && value && !/^[+\d\s()\-]{5,40}$/.test(value))
        throw new ApiError(400, "invalid_phone", "رقم التواصل غير صحيح");
      return [key, value || null];
    }),
  ) as Record<
    "contactName" | "contactPhone" | "city" | "activity",
    string | null
  >;
}
