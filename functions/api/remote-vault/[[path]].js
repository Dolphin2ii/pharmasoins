// Cloudflare Pages Function: Zero-knowledge remote vault mirror endpoints under /api/remote-vault/*.
// Fails closed with configured: false until REMOTE_VAULT_DB (D1) is bound.

import { createD1RemoteVaultStore, handleRemoteVaultRequest } from '../../../cloudflare/worker/remote-vault-core.mjs';

export const onRequest = async (context) => {
  const { request, env } = context;
  const store = env?.REMOTE_VAULT_DB
    ? createD1RemoteVaultStore(env.REMOTE_VAULT_DB, env?.REMOTE_VAULT_BUCKET ?? null)
    : null;
  const waitUntil = typeof context?.waitUntil === 'function'
    ? (promise) => context.waitUntil(promise)
    : null;
  return handleRemoteVaultRequest(request, env, { store, waitUntil });
};
