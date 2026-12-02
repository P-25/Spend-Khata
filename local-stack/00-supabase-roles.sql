-- Mimics the bits of Supabase that 01-schema.sql relies on (local testing only).
create schema if not exists extensions;
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role authenticator login password 'local-only' noinherit;
grant anon, authenticated to authenticator;
grant usage on schema public, extensions to anon, authenticated;
