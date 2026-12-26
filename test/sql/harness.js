// Harnais de test : Postgres réel (PGlite) + simulation minimale de Supabase
// (schéma auth, rôles, schéma storage, privilèges par défaut).
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = join(here, '..', '..', 'supabase', 'migrations');

const BOOTSTRAP = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant anon, authenticated, service_role to current_user;

create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb default '{}'::jsonb,
  email_confirmed_at timestamptz,
  created_at timestamptz default now()
);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
create function auth.jwt() returns jsonb language sql stable as
  $$ select jsonb_build_object('sub', current_setting('request.jwt.claim.sub', true), 'role', auth.role()) $$;

create schema storage;
create table storage.buckets (id text primary key, name text, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select string_to_array(name, '/') $$;

grant usage on schema public, auth, storage to anon, authenticated, service_role;
grant select on auth.users to service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
grant all on all tables in schema storage to service_role;
grant select on storage.objects to anon, authenticated;
grant select on storage.buckets to anon, authenticated;

-- privilèges par défaut identiques à Supabase
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

export async function newDb({ skip = ['_cron'] } = {}) {
  const db = new PGlite();
  await db.exec(BOOTSTRAP);
  const files = readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (skip.some(s => f.includes(s))) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, f), 'utf8');
    try { await db.exec(sql); }
    catch (e) { console.error('MIGRATION_PARSE_DEBUG', f, Object.getOwnPropertyNames(e).map(k => [k, e[k]])); e.message = `[${f}] ${e.message}`; throw e; }
  }
  return db;
}

// Exécute `fn` en tant qu'un rôle/utilisateur donné (simule PostgREST).
export async function as(db, who, sql, params = []) {
  const role = who === 'anon' ? 'anon' : who === 'service' ? 'service_role' : who === 'postgres' ? null : 'authenticated';
  const sub = ['anon', 'service', 'postgres'].includes(who) ? '' : who;
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${sub}', false), set_config('request.jwt.claim.role', '${role ?? ''}', false)`);
  if (role) await db.exec(`set role ${role}`);
  try { return await db.query(sql, params); }
  finally { await db.exec('reset role'); }
}
export async function asSafe(db, who, sql, params = []) {
  try { return { ok: true, res: await as(db, who, sql, params) }; }
  catch (e) { return { ok: false, err: e }; }
}
