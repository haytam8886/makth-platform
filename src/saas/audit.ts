import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

export async function writeAudit(client: PoolClient, companyId: string | null, actorId: string, action: string, data: Record<string, unknown> = {}): Promise<void> {
  await client.query('INSERT INTO mk_audit(id,company_id,actor_id,action,data) VALUES($1,$2,$3,$4,$5)',
    [randomUUID(), companyId, actorId, action, JSON.stringify(data)]);
}
