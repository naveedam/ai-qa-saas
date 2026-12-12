import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@qa/shared';
import { config } from './config';

let client: SupabaseClient<Database> | null = null;

/** Service-role client. Lives only in the worker process; never exposed to the browser. */
export function db(): SupabaseClient<Database> {
  if (!client) {
    if (!config.supabaseUrl || !config.serviceRoleKey) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
    client = createClient<Database>(config.supabaseUrl, config.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return client;
}

export function must<T>(r: { data: T; error: { message: string } | null }, what: string): NonNullable<T> {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  if (r.data === null) throw new Error(`${what}: no data`);
  return r.data as NonNullable<T>;
}

export async function uploadArtifact(orgId: string, path: string, body: Buffer, contentType = 'image/jpeg'): Promise<string | null> {
  const key = `${orgId}/${path}`;
  const { error } = await db().storage.from('artifacts').upload(key, body, { contentType, upsert: true });
  if (error) { console.warn(`artifact upload failed (${key}): ${error.message}`); return null; }
  return key;
}

/** For writes that return no rows (insert/update/upsert without .select()): only the error matters. */
export function check(r: { error: { message: string } | null }, what: string): void {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
}
