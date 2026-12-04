import { createHmac, timingSafeEqual } from "node:crypto";
export const COMPANY_COOKIE = "makth_company";
const secret = () => {
  const key = process.env.AUTH_SECRET;
  if (!key || key.length < 32)
    throw Error("Company scope signing key is required");
  return key;
};
export function companyScopeToken(companyId: string, now = Date.now()) {
  const body = companyId + "." + (now + 30 * 86400000);
  return (
    body +
    "." +
    createHmac("sha256", secret())
      .update("makth-company\0" + body)
      .digest("base64url")
  );
}
export function companyScope(value?: string | null, now = Date.now()) {
  if (!value) return null;
  const [id, expires, sig, ...rest] = value.split(".");
  if (
    rest.length ||
    !/^mk_[a-f0-9]{32}$/.test(id) ||
    !/^\d{13}$/.test(expires) ||
    Number(expires) <= now ||
    !sig
  )
    return null;
  const body = id + "." + expires,
    expected = createHmac("sha256", secret())
      .update("makth-company\0" + body)
      .digest();
  const given = Buffer.from(sig, "base64url");
  return given.length === expected.length && timingSafeEqual(given, expected)
    ? id
    : null;
}
export const isSystemOperator = (tenant: string, id: string) =>
  id === "u_gb_" + tenant || id === "u_gbt_" + tenant;
