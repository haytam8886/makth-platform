export function queueKey(
  companyId: string,
  userId: string,
  kind: string,
): string {
  if (!companyId || !userId) throw new Error("Queue identity is required");
  return `makth:v1:${encodeURIComponent(companyId)}:${encodeURIComponent(userId)}:${kind}`;
}
export function retryable(status?: number): boolean {
  return (
    !status ||
    status === 402 ||
    status === 408 ||
    status === 425 ||
    status === 429 ||
    status >= 500
  );
}
