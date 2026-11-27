import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { Pool } from 'pg';
import { COOKIE, sessionToken } from '@/src/platform/auth';
import { demoInvite } from './invite-config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const tenant = 'sora';
const hotel = 'h1';
const allowed = [
  'u_cb7f0cc7b98c4100',
  'u_53e39dc3459e4d6b',
  'u_5bcaa41dc4ae45d9',
  'u_6faf2a65841a4141',
  'u_ee3b2be55bf14298',
];

type DemoAccount = {
  id: string;
  name: string;
  role: 'reporter' | 'tech';
  session_v: number;
  tenant_id: string;
};

let pool: Pool | undefined;
async function accounts() {
  const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!connectionString) throw new Error('Database connection missing');
  pool ??= new Pool({ connectionString, max: 2, connectionTimeoutMillis: 5000 });
  const result = await pool.query<DemoAccount>(`
    SELECT u.id, u.tenant_id, u.role, u.data->>'name' AS name,
           (u.data->>'session_v')::integer AS session_v
      FROM public.users u
     WHERE u.tenant_id = $1 AND u.id = ANY($3::text[])
       AND u.role IN ('reporter', 'tech')
       AND u.data->>'test' = 'true' AND u.data->>'active' = 'true'
       AND jsonb_typeof(u.data->'session_v') = 'number'
       AND EXISTS (
         SELECT 1 FROM public.memberships m
          WHERE m.tenant_id = u.tenant_id AND m.user_id = u.id
            AND m.hotel_id = $2 AND m.data->>'role' = u.role
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.maint_tickets t
          WHERE t.tenant_id = u.tenant_id AND t.hotel_id = $2
            AND COALESCE(t.data->>'test','false') <> 'true'
            AND NOT COALESCE(t.data->'events' @> '[{"type":"migrated"}]'::jsonb, false)
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.memberships m
          WHERE m.tenant_id = u.tenant_id AND m.user_id = u.id
            AND m.hotel_id IS DISTINCT FROM $2
       )
     ORDER BY CASE WHEN u.role = 'reporter' THEN 0 ELSE 1 END, name
  `, [tenant, hotel, allowed]);
  return result.rows;
}

const noCache = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: noCache });
}

function inviteValid(token: unknown) {
  const hash = process.env.SORA_DEMO_LINK_HASH || demoInvite.hash;
  const expires = Number(process.env.SORA_DEMO_EXPIRES_AT || demoInvite.expiresAt);
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token) ||
      !/^[0-9a-f]{64}$/.test(hash) || !Number.isSafeInteger(expires) || Date.now() >= expires) {
    return false;
  }
  return timingSafeEqual(createHash('sha256').update(token).digest(), Buffer.from(hash, 'hex'));
}

export async function POST(request: NextRequest) {
  if (process.env.VERCEL_ENV !== 'production') return json({ error: 'رابط التجربة يعمل على موقع الصيانة.' }, 403);
  const origin = request.headers.get('origin');
  const expected = `https://${request.headers.get('host')}`;
  if (origin !== expected || !request.headers.get('content-type')?.startsWith('application/json')) {
    return json({ error: 'الطلب غير صالح.' }, 403);
  }
  const body = await request.json().catch(() => null);
  if (!inviteValid(body?.token)) return json({ error: 'رابط التجربة غير صالح أو انتهت مدته.' }, 403);
  const id = body?.id;
  if (id !== undefined && (typeof id !== 'string' || !allowed.includes(id))) {
    return json({ error: 'الحساب غير متاح للتجربة.' }, 403);
  }

  try {
    const eligible = await accounts();
    if (id === undefined) return json({ accounts: eligible.map(({ id, name, role }) => ({ id, name, role })) });
    const account = eligible.find((entry) => entry.id === id);
    if (!account) return json({ error: 'الحساب غير متاح للتجربة.' }, 403);
    const response = json({ ok: true });
    response.cookies.set(COOKIE, sessionToken(account as Parameters<typeof sessionToken>[0]), {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 2 * 3600,
    });
    return response;
  } catch {
    return json({ error: 'تعذّر فتح الصيانة الآن. حاول مرة ثانية.' }, 503);
  }
}

export function GET() {
  const nonce = randomBytes(16).toString('base64');
  return new NextResponse(`<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>تجربة صيانة سُرى</title>
<style nonce="${nonce}">
:root{font-family:system-ui,sans-serif;color:#18352b;background:#f2f6f4}
main{width:min(100% - 2rem,30rem);margin:12vh auto 3rem}
h1{margin:0;font-size:1.75rem}p{color:#435f55}
#accounts{display:grid;gap:.65rem;margin-top:1.5rem}
button{font:inherit;text-align:start;cursor:pointer;min-height:3.4rem;padding:.85rem 1rem;border:1px solid #c6d9cf;border-radius:.75rem;background:white;color:inherit}
button:focus-visible{outline:3px solid #277e61;outline-offset:2px}
button:disabled{opacity:.6;cursor:wait}
small{font-size:.85em;color:#435f55;display:block;margin-top:.25rem}
</style></head>
<body><main><h1>تجربة صيانة سُرى</h1>
<p id="status" role="status">جاري فتح رابط التجربة…</p>
<div id="accounts"></div>
<noscript>فعّل JavaScript لاختيار حساب التجربة.</noscript>
</main>
<script nonce="${nonce}">
const status = document.getElementById('status');
const list = document.getElementById('accounts');
const token = location.hash.slice(1);
if (token) history.replaceState(null, '', location.pathname);
async function request(id) {
  const response = await fetch('/demo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, id })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
async function openAccount(id) {
  const buttons = [...list.querySelectorAll('button')];
  buttons.forEach(button => { button.disabled = true; });
  status.textContent = 'جاري فتح حساب التجربة…';
  try {
    await request(id);
    location.replace('/');
  } catch (error) {
    status.textContent = error.message || 'تعذّر تسجيل الدخول.';
    buttons.forEach(button => { button.disabled = false; });
  }
}
async function start() {
  if (!token) {
    status.textContent = 'افتح رابط الدعوة الكامل لتجربة الصيانة.';
    return;
  }
  try {
    const { accounts } = await request();
    status.textContent = accounts.length ? 'اختر حسابًا للدخول إلى الصيانة.' : 'ما فيه حسابات تجربة متاحة الآن.';
    for (const account of accounts) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = account.name;
      const role = document.createElement('small');
      role.textContent = account.role === 'reporter' ? 'مبلّغ' : 'فني';
      button.append(role);
      button.addEventListener('click', () => openAccount(account.id));
      list.append(button);
    }
  } catch (error) {
    status.textContent = error.message || 'تعذّر فتح رابط التجربة.';
  }
}
start();
</script></body></html>`, {
    headers: {
      ...noCache,
      'Content-Type': 'text/html; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`,
    },
  });
}
