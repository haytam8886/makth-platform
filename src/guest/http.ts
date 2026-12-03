import { ApiError, json } from '@/src/saas/http';

export async function readGuestBody(request: Request): Promise<unknown> {
  const limit = 8 * 1024;
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    throw new ApiError(415, 'json_required', 'أرسل الطلب بصيغة JSON.');
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, 'invalid_json', 'الطلب غير صالح.');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) { await reader.cancel(); throw new ApiError(413, 'body_too_large', 'حجم الطلب أكبر من المسموح.'); }
      chunks.push(chunk.value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ApiError(400, 'invalid_json', 'الطلب غير صالح.'); }
}

export function guestJson(data: unknown, status = 200) {
  const response = json(data, status);
  response.headers.set('cache-control', 'private, no-store');
  response.headers.set('referrer-policy', 'no-referrer');
  response.headers.set('x-robots-tag', 'noindex, nofollow');
  return response;
}
