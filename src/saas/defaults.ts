// Operational defaults copied from the source maintenance module; no demo data or accounts.
export const MAINTENANCE_TIMING = {
  prio: { urgent: { respond_m: 15, fix_m: 120 }, high: { respond_m: 30, fix_m: 360 }, normal: { respond_m: 120, fix_m: 1440 }, low: { respond_m: 480, fix_m: 4320 } },
  escalation: [{ when: 'respond', after_m: 0, to: 'admin' }, { when: 'fix', after_m: 0, to: 'tech' }, { when: 'fix', after_m: 120, to: 'admin' }],
  remind_m: 1440, autoclose_m: 2880,
};
