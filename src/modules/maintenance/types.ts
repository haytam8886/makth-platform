import type { PlatformDB } from '@/src/platform/types';
export type Status = 'new' | 'assigned' | 'in_progress' | 'on_hold' | 'done' | 'closed' | 'cancelled';
export type Priority = 'urgent' | 'high' | 'normal' | 'low';
// الأوقات كلها بالدقائق ومن الإعدادات (ما فيه رقم ثابت في الكود). الترتيب: التصنيف ← الفندق ← الافتراضي للحساب
export interface EscStage { when: 'respond' | 'fix'; after_m: number; to: 'admin' | 'tech' | string } // string = user_id
export interface Timing { prio: Record<Priority, { respond_m: number; fix_m: number }>; escalation: EscStage[]; remind_m: number; autoclose_m: number }
export type TimingPatch = { prio?: Partial<Record<Priority, Partial<{ respond_m: number; fix_m: number }>>>; escalation?: EscStage[]; remind_m?: number; autoclose_m?: number };
export interface MaintCategory { id: string; tenant_id: string; name: string; icon: string; issues: string[]; prio: Record<string, Priority>; tech_id: string | null; active: boolean; timing?: TimingPatch | null }
export interface MaintInvoice { id: string; attachment_id: string; amount: number | null; note?: string; at: number; by: string }
export interface MaintEvent { at: number; by: string; type: string; note?: string; client_action_id?: string; client_action_hash?: string }
export interface MaintTicket {
  id: string; tenant_id: string; no: number; version: number;
  hotel_id: string; location_id: string; category_id: string; issue: string; desc?: string; photo_id?: string | null;
  priority: Priority; status: Status; reporter_id: string; tech_id: string | null;
  created_at: number; updated_at: number; assigned_at?: number; accepted_at?: number; started_at?: number; done_at?: number; closed_at?: number;
  respond_due?: number; due_at: number; escalated?: boolean; esc_done?: number[]; remind_sent?: boolean;
  before_id?: string | null; after_id?: string | null; invoices: MaintInvoice[];
  hold_reason?: string; reopen_count: number; reopen_reason?: string; close_reason?: string; cancel_reason?: string;
  client_id?: string; test?: boolean; events: MaintEvent[];
  ext?: { app: 'guest'; request_id: string; request_no: number; mapped: boolean };
}
export interface IntegFaultMap { id: string; tenant_id: string; source: string; source_code: string; category_id: string; issue: string; active: boolean; updated_at?: number }
export interface MaintDB { maint_categories: MaintCategory[]; maint_tickets: MaintTicket[]; integ_fault_map: IntegFaultMap[] }
export type DB = PlatformDB & MaintDB;
export const MODULE = 'maintenance';
