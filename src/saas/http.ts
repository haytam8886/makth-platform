export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); this.name = 'ApiError'; }
}

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

export function apiError(error: unknown): Response {
  if (error instanceof ApiError) return json({ error: error.message, code: error.code }, error.status);
  if (error instanceof SyntaxError) return json({ error: 'صيغة الطلب غير صحيحة', code: 'invalid_json' }, 400);
  // Never include SQL, connection URLs, auth tokens or provider responses in the response/log.
  console.error('[makth-api] request failed', error instanceof Error ? error.name : 'UnknownError');
  return json({ error: 'تعذر إكمال الطلب. يرجى المحاولة لاحقًا', code: 'internal_error' }, 500);
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  if (!origin || origin === 'null') throw new ApiError(403, 'invalid_origin', 'مصدر الطلب غير مسموح');
  let allowed: boolean;
  try {
    const source=new URL(origin),target=new URL(request.url);
    const internal=['localhost','127.0.0.1','[::1]'].includes(target.hostname);
    // Next's standalone route adapter can normalize the internal URL to localhost.
    // Use the received Host only in that case; never trust X-Forwarded-Host.
    const host=internal?request.headers.get('host')||target.host:target.host;
    const canonical=process.env.BETTER_AUTH_URL||process.env.APP_URL;
    const trustedTLSProxy=internal&&canonical&&source.origin===new URL(canonical).origin;
    allowed=source.host.toLowerCase()===host.toLowerCase()&&(source.protocol===target.protocol||Boolean(trustedTLSProxy));
  } catch { allowed = false; }
  if (!allowed || ['cross-site', 'none'].includes(request.headers.get('sec-fetch-site') || ''))
    throw new ApiError(403, 'invalid_origin', 'مصدر الطلب غير مسموح');
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    throw new ApiError(415, 'json_required', 'استخدم صيغة JSON');
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  if (Number(request.headers.get('content-length') || 0) > 16_384) throw new ApiError(413, 'body_too_large', 'حجم الطلب أكبر من المسموح');
  if (reader) {
    try {
      while (true) {
        const chunk = await reader.read(); if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 16_384) { await reader.cancel(); throw new ApiError(413, 'body_too_large', 'حجم الطلب أكبر من المسموح'); }
        chunks.push(chunk.value);
      }
    } finally { reader.releaseLock(); }
  }
  const body = Buffer.concat(chunks).toString('utf8');
  const value = JSON.parse(body);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400, 'invalid_body', 'بيانات الطلب غير صحيحة');
  return value;
}
