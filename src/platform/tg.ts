import { safeEq } from './auth';
// تلقرام اختياري: إذا ما فيه توكن ما يصير شي. الـ chat_id اللي يبدأ بـ dry: ما يروح لتلقرام أبدًا (للاختبار)
const token = () => process.env.TELEGRAM_BOT_TOKEN || '';
export const tgEnabled = () => !!token();
export const tgUsername = () => (process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '');
export const adminChat = () => process.env.TELEGRAM_ADMIN_CHAT_ID || '';
export const isDry = (chat?: string | null) => !!chat && chat.startsWith('dry:');
// حارس الإرسال (حكم القائد 8ada98b7، الخطة 9.7/9.8): الإرسال الحقيقي بس لو TELEGRAM_SEND_MODE قيمته 'live' بالضبط. غايب أو أي قيمة ثانية = dry (يفشل مغلق)
export const tgSendLive = () => process.env.TELEGRAM_SEND_MODE === 'live';
export const tgSendMode = (): 'dry' | 'live' => (tgSendLive() ? 'live' : 'dry');
export const webhookOk = (h: string | null) => !!process.env.TELEGRAM_WEBHOOK_SECRET && !!h && safeEq(h, process.env.TELEGRAM_WEBHOOK_SECRET);
export async function tgCall(method: string, body: any): Promise<any> {
  if (!tgSendLive()) return { ok: false, description: 'send_mode dry' }; // قبل أي fetch، ولكل الطرق (sendMessage وanswerCallbackQuery وsetWebhook وغيرها)
  if (!token()) return { ok: false, description: 'no token' };
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch(`https://api.telegram.org/bot${token()}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    clearTimeout(t); return await r.json();
  } catch (e: any) { return { ok: false, description: e?.message || 'network' }; }
}
