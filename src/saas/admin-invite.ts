import { createHash } from 'node:crypto';
import type { Actor } from './context';
import { transaction } from './db';
import { ApiError } from './http';
import { writeAudit } from './audit';

export async function acceptAdminInvite(actor: Actor, token: unknown) {
  if (!actor.email || actor.companyId) throw new ApiError(403, 'admin_identity_required', 'استخدم حساب إدارة مستقلًا موثق البريد');
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new ApiError(400, 'invalid_invite', 'الدعوة غير صالحة أو انتهت');
  const hash = createHash('sha256').update(token).digest('hex');
  await transaction(async client => {
    const [invite] = (await client.query(`SELECT id,email FROM mk_admin_invites WHERE token_hash=$1
      AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now() FOR UPDATE`, [hash])).rows;
    if (!invite || invite.email.toLowerCase() !== actor.email!.toLowerCase()) throw new ApiError(400, 'invalid_invite', 'الدعوة غير صالحة أو البريد لا يطابق المدعو');
    await client.query('INSERT INTO mk_platform_admins(user_id) VALUES($1) ON CONFLICT DO NOTHING', [actor.userId]);
    await client.query('UPDATE mk_admin_invites SET used_at=now() WHERE id=$1', [invite.id]);
    await client.query('UPDATE mk_auth_session SET mfa_verified_at=NULL WHERE "userId"=$1', [actor.userId]);
    await writeAudit(client, null, actor.userId, 'platform.admin_invite_accepted', { inviteId: invite.id });
  });
  return { ok: true, mfaRequired: true };
}
