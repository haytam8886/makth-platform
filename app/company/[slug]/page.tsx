import { notFound, redirect } from "next/navigation";
export default async function CompanyLogin({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug)) notFound();
  redirect("/account?company=" + encodeURIComponent(slug));
}
