// الأساس المشترك للمنصة: ما يعرف شي عن أي تطبيق
export type Role = 'reporter' | 'tech' | 'admin';
export interface TenantSettings { [k: string]: any }
export interface Tenant { id: string; tenant_id: string; name: string; seq: number; settings: TenantSettings }
export interface Hotel { id: string; tenant_id: string; name: string; settings?: Record<string, any> }
// public_token: فاضي الحين، محجوز لباركود أو NFC لكل غرفة لاحقًا
export interface Location { id: string; tenant_id: string; hotel_id: string; name: string; active: boolean; public_token: string | null }
export interface User { id: string; tenant_id: string; name: string; title?: string; role: Role; pin_hmac?: string | null; pin_set_at?: number; last_login_at?: number; session_v: number; tg_chat_id?: string | null; active: boolean; test?: boolean; lang?: string | null; lang_ok?: boolean }
export interface Membership { id: string; tenant_id: string; user_id: string; hotel_id: string | null; role: Role }
export interface TenantModule { id: string; tenant_id: string; module: string; enabled: boolean; hotel_id: string | null }
export interface Notification { id: string; tenant_id: string; user_id: string; ref_id: string; text: string; k?: string; v?: Record<string, any>; at: number; read: boolean; test?: boolean; hidden?: boolean; hidden_at?: number; hidden_by?: string; archived_at?: number }
export interface OutboxItem { id: string; tenant_id: string; event_key: string; chat_id: string; body: string; buttons?: { text: string; data: string }[]; status: 'pending' | 'sent' | 'dry_run' | 'failed'; attempts: number; created_at: number; sent_at?: number; error?: string; test?: boolean }
export interface Invite { id: string; tenant_id: string; user_id: string; token_hash: string; created_at: number; expires_at: number; fails: number; fails_total?: number; locks?: number; locked_until?: number; revoked?: boolean; used_at?: number }
export interface TgLink { id: string; tenant_id: string; user_id: string; token_hash: string; expires_at: number; used_at?: number }
export interface Attachment { id: string; tenant_id: string; ref_id: string | null; kind: string; path: string; content_type: string; uploaded_by: string; at: number }
export interface PlatformDB {
  v: number;
  tenants: Tenant[]; hotels: Hotel[]; locations: Location[]; users: User[]; memberships: Membership[]; tenant_modules: TenantModule[];
  notifications: Notification[]; outbox: OutboxItem[]; invites: Invite[]; tg_links: TgLink[]; attachments: Attachment[];
}
