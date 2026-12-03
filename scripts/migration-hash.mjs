import {createHash} from 'node:crypto';
const sha=value=>createHash('sha256').update(value).digest('hex');
// A checkout must not change the migration ledger merely because Windows uses CRLF.
export function migrationHashes(sql){
 const canonical=sql.replace(/\r\n/g,'\n');
 return {checksum:sha(canonical),compatible:new Set([sha(sql),sha(canonical),sha(canonical.replace(/\n/g,'\r\n'))])};
}
