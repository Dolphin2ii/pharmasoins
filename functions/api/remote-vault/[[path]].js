// Cloudflare Pages Function: Zero-knowledge remote vault mirror endpoints under /api/remote-vault/*.
// Fails closed with configured: false until REMOTE_VAULT_DB (D1) is bound.

import { createD1RemoteVaultStore, handleRemoteVaultRequest } from '../../../cloudflare/worker/remote-vault-core.mjs';

export const onRequest = async ({ request, env }) => {
  const store = env?.REMOTE_VAULT_DB
    ? createD1RemoteVaultStore(env.REMOTE_VAULT_DB, env?.REMOTE_VAULT_BUCKET ?? null)
    : null;
  return handleRemoteVaultRequest(request, env, { store });
};
