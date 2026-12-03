import type { PlatformDB, OutboxItem } from './types';
import { rid } from './auth';
import { tgCall, isDry, tgEnabled, tgSendLive } from './tg';
import { tx, operationalTx, NOOP } from './store';
import { isTestTenant } from './guard';

// يتسجل داخل نفس المعاملة اللي حفظت التغيير، والإرسال بعد الحفظ. event_key فريد فما يتكرر
// opts.test: السياق اختبار (حساب اختبار/تجريبي أو tenant اختبار) ← ما يمر إلا dry:
export function enqueue(db: PlatformDB, tenant: string, eventKey: string, chats: (string | null | undefined)[], body: string, buttons?: OutboxItem['buttons'], opts: { test?: boolean } = {}) {
  const test = !!opts.test || isTestTenant(db, tenant);
  for (const chat of new Set(chats.filter(Boolean) as string[])) {
    if (test && !isDry(chat)) continue; // الحارس المركزي
    const key = eventKey + '>' + chat; if (db.outbox.some((o) => o.event_key === key)) continue;
    db.outbox.push({ id: rid('ob'), tenant_id: tenant, event_key: key, chat_id: chat, body, buttons, status: 'pending', attempts: 0, created_at: Date.now(), ...(test ? { test: true } : {}) } as OutboxItem);
  }
  // سقف لكل tenant: نخلي آخر 300 رسالة
  const mine = db.outbox.filter((o) => o.tenant_id === tenant);
  if (mine.length > 300) { const drop = new Set(mine.slice(0, mine.length - 300).filter((o) => o.status !== 'pending').map((o) => o.id)); db.outbox = db.outbox.filter((o) => !drop.has(o.id)); }
}

export async function deliver(init: () => Promise<any>, tenant: string) {
  const claim = rid('cl'); const now = Date.now();
  // نحجز الرسايل باسم هالمحاولة، فلو اشتغل deliver مرتين بنفس الوقت ما تنرسل الرسالة مرتين
  const { doc } = await operationalTx(init, (db: PlatformDB) => {
    const pend = db.outbox.filter((o) => o.tenant_id === tenant && o.status === 'pending' && o.attempts < 5 && (!(o as any).claimed_at || now - (o as any).claimed_at > 30000));
    if (!pend.length) return NOOP;
    for (const o of pend) {
      // خط دفاع ثاني وقت الإرسال: رسالة اختبار لمحادثة حقيقية تنحجب
      if (!isDry(o.chat_id) && ((o as any).test || isTestTenant(db, tenant))) { o.status = 'failed'; o.error = 'blocked: test context'; continue; }
      // حارس الإرسال: الوضع مو live ← الصف dry_run قبل tgCall. dry_run حالة نهائية (pend يختار pending بس) فما ينعاد لو صار live بعدين
      if (!isDry(o.chat_id) && !tgSendLive()) { o.status = 'dry_run'; o.sent_at = now; o.error = 'send_mode dry'; continue; }
      if (isDry(o.chat_id) || !tgEnabled()) { o.status = 'dry_run'; o.sent_at = now; if (!isDry(o.chat_id)) o.error = 'telegram off'; }
      else { o.attempts++; (o as any).claimed_at = now; (o as any).claim = claim; }
    }
  }, tenant);
  const mine = (doc as PlatformDB).outbox.filter((o) => (o as any).claim === claim && o.status === 'pending');
  if (!mine.length) return;
  const results: Record<string, { ok: boolean; err?: string }> = {};
  await Promise.all(mine.map(async (o) => {
    const r = await tgCall('sendMessage', { chat_id: o.chat_id, text: o.body, parse_mode: 'HTML', disable_web_page_preview: true, ...(o.buttons?.length ? { reply_markup: { inline_keyboard: [o.buttons.map((b) => ({ text: b.text, callback_data: b.data }))] } } : {}) });
    results[o.id] = { ok: !!r.ok, err: r.ok ? undefined : String(r.description || 'failed').slice(0, 120) };
    if (!r.ok) console.warn('[tg] send failed', o.event_key.split('>')[0], results[o.id].err); // نسجل بهدوء ونكمل
  }));
  // Persist the outcome of an already claimed dispatch even if access expired
  // in flight; denying this acknowledgement would cause duplicate deliveries.
  await tx(init, (db: PlatformDB) => {
    for (const o of db.outbox) { const r = results[o.id]; if (!r) continue; if (r.ok) { o.status = 'sent'; o.sent_at = Date.now(); o.error = undefined; } else { o.error = r.err; if (o.attempts >= 5) o.status = 'failed'; } }
  }, tenant);
}
