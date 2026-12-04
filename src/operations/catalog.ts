import type {Timing} from '@/src/modules/maintenance/types';
export const CATS = [
  { id: 'c1', name: 'سباكة', icon: '💧', tech_id: 'u_tech1', issues: { 'تسريب مويه': 'high', 'انسداد مغسلة': 'normal', 'سيفون خربان': 'normal', 'ما فيه مويه حارة': 'high' } },
  { id: 'c2', name: 'كهرباء', icon: '⚡', tech_id: 'u_tech2', issues: { 'لمبة طافية': 'normal', 'فيش ما يشتغل': 'normal', 'انقطاع كهرباء': 'urgent', 'مفتاح خربان': 'normal' } },
  { id: 'c3', name: 'تكييف', icon: '❄️', tech_id: 'u_tech2', issues: { 'المكيف ما يبرد': 'high', 'صوت عالي': 'normal', 'تسريب من المكيف': 'high', 'الريموت ما يشتغل': 'low' } },
  { id: 'c4', name: 'أثاث وأبواب', icon: '🚪', tech_id: 'u_tech3', issues: { 'قفل الباب': 'urgent', 'كرسي مكسور': 'normal', 'دولاب': 'low', 'ستارة': 'low' } },
  { id: 'c5', name: 'أجهزة', icon: '📺', tech_id: null, issues: { 'التلفزيون': 'normal', 'الثلاجة الصغيرة': 'normal', 'الغلاية': 'low', 'السيف': 'high' } },
];
export const DEFAULT_TIMING: Timing = {
  prio: { urgent: { respond_m: 15, fix_m: 120 }, high: { respond_m: 30, fix_m: 360 }, normal: { respond_m: 120, fix_m: 1440 }, low: { respond_m: 480, fix_m: 4320 } },
  escalation: [{ when: 'respond', after_m: 0, to: 'admin' }, { when: 'fix', after_m: 0, to: 'tech' }, { when: 'fix', after_m: 120, to: 'admin' }],
  remind_m: 1440, autoclose_m: 2880,
};
