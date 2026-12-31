import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../supabase/migrations/20261230000001_academy.sql', import.meta.url), 'utf8');

const tables = [
  'video_categories','educational_videos','video_playlists','playlist_videos',
  'learning_paths','lessons','lesson_sections','exercises','exercise_attempts',
  'video_progress','video_bookmarks','learning_progress',
];

test('Académie : toutes les entités pédagogiques sont créées', () => {
  for (const table of tables) assert.ok(migration.includes('create table public.' + table + ' ('), table);
});

test('Académie : toutes les tables activent RLS et protègent les écritures', () => {
  const rlsLoop = migration.match(/foreach t in array array\[([\s\S]*?)\] loop([\s\S]*?)end loop;/);
  assert.ok(rlsLoop, 'boucle de sécurité RLS absente');
  for (const table of tables) assert.ok(rlsLoop[1].includes(`'${table}'`), table);
  assert.match(rlsLoop[2], /alter table public\.%I enable row level security/);
  assert.ok(migration.includes('public.is_admin()'));
  assert.ok(migration.includes('user_id = auth.uid()'));
});

test('Académie : les solutions d’exercices ne sont pas sélectionnables publiquement', () => {
  assert.ok(migration.includes('grant select (id, lesson_id, title, fen, explanation, theme, level, difficulty, is_published, created_at)'));
  assert.ok(!migration.includes('grant select on public.exercises to anon, authenticated'));
});

test('Académie : identifiants YouTube validés et doublons empêchés', () => {
  assert.ok(migration.includes("youtube_video_id text not null unique check (youtube_video_id ~ '^[A-Za-z0-9_-]{11}$')"));
});

test('Académie : catégories initiales insérées sans doublons', () => {
  for (const slug of ['initiation','tactique','strategie','ouvertures','finales','calcul','analyse','competition']) assert.ok(migration.includes("'" + slug + "'"), slug);
  assert.ok(migration.includes('on conflict (slug) do nothing'));
});
