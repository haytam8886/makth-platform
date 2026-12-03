import { randomUUID, timingSafeEqual } from 'node:crypto';
import { query } from '@/src/saas/db';
import { apiError, ApiError, json } from '@/src/saas/http';
import { processCancellations, processInbox, reconcile } from '@/src/billing/events';
import { queueReminders, sendNotices } from '@/src/billing/notices';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
async function run(request: Request) {
  try {
    const secret = process.env.CRON_SECRET;
    const header = request.headers.get('authorization') || '';
    const expected = 'Bearer ' + (secret || '');
    if (!secret || header.length !== expected.length || !timingSafeEqual(Buffer.from(header), Buffer.from(expected))) throw new ApiError(401, 'JOB_UNAUTHORIZED', 'Unauthorized.');
    const inbox = await processInbox();
    const sync = await reconcile();
    const cancellations = await processCancellations();
    await queueReminders();
    const notices = await sendNotices();
    const outcome = { inbox, reconciliation: sync, cancellations, notices };
    await query('INSERT INTO mk_audit(id,actor_id,action,data) VALUES($1,$2,$3,$4)', [randomUUID(), 'billing-worker', 'billing.reconciliation.run', outcome]);
    return json(outcome);
  } catch (error) { return apiError(error); }
}
export { run as GET, run as POST };
