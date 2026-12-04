/** Non-secret storage namespace only; authorization always stays on the server. */
export function operationalStorageKey(actor: string | null, key: string) {
  if (["sora_lang", "sora_login_wait"].includes(key)) return key;
  return actor ? "makth:" + encodeURIComponent(actor) + ":" + key : null;
}
