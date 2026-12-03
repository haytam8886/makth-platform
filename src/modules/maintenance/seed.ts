import type { DB, Timing } from './types';
import { backfillRoomTokens } from '@/src/platform';

// Operational defaults only. Accounts and companies use the verified onboarding flow.
export const DEFAULT_TIMING: Timing = {
  prio: { urgent: { respond_m: 15, fix_m: 120 }, high: { respond_m: 30, fix_m: 360 }, normal: { respond_m: 120, fix_m: 1440 }, low: { respond_m: 480, fix_m: 4320 } },
  escalation: [{ when: 'respond', after_m: 0, to: 'admin' }, { when: 'fix', after_m: 0, to: 'tech' }, { when: 'fix', after_m: 120, to: 'admin' }],
  remind_m: 1440, autoclose_m: 2880,
};
export function ensureDefaults(db: DB): boolean {
  let changed = backfillRoomTokens(db);
  for (const tenant of db.tenants) {
    tenant.settings ||= {};
    if (!tenant.settings.maint_timing) { tenant.settings.maint_timing = structuredClone(DEFAULT_TIMING); changed = true; }
  }
  return changed;
}
// Compatibility with retained handlers; no Sora data is imported or seeded.
export function ensureGuestBridge(_db: DB) { return false; }
export function seedCatalog(_db: DB) { }
export function emptyDB(): DB {
  return { v: 0, tenants: [], hotels: [], locations: [], users: [], memberships: [], tenant_modules: [], notifications: [], outbox: [], invites: [], tg_links: [], attachments: [], maint_categories: [], maint_tickets: [], integ_fault_map: [] };
}
export async function initDoc(): Promise<DB> { return emptyDB(); }
