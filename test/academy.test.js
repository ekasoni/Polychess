import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../supabase/migrations/20261230000001_academy.sql', import.meta.url), 'utf8');

test('Académie : toutes les entités pédagogiques sont créées', () => {
  for (const table of [
    'video_categories','educational_videos','video_playlists','playlist_videos',
    'learning_paths','lessons','lesson_sections','exercises','exercise_attempts',
    'video_progress','video_bookmarks','learning_progress',
  ]) assert.match(migration, new RegExp('create table public\\.' + table + '\\b', 'i'), table);
});

test('Académie : toutes les tables activent RLS et protègent les écritures', () => {
  for (const table of [
    'video_categories','educational_videos','video_playlists','playlist_videos',
    'learning_paths','lessons','lesson_sections','exercises','exercise_attempts',
    'video_progress','video_bookmarks','learning_progress',
  ]) {
    assert.match(migration, new RegExp("alter table public\\." + table + " enable row level security", 'i'), table);
  }
  assert.match(migration, /public\\.is_admin\\(\\)/);
  assert.match(migration, /user_id = auth\\.uid\\(\\)/);\n  assert.match(migration, /grant select \\(id, lesson_id, title, fen, explanation, theme, level, difficulty, is_published, created_at\\)\\s+on public\\.exercises/i);\n  assert.doesNotMatch(migration, /grant select on public\\.exercises to anon, authenticated/i);
});

test('Académie : identifiants YouTube validés et doublons empêchés', () => {
  assert.match(migration, /youtube_video_id text not null unique check \\(youtube_video_id ~ '\^\[A-Za-z0-9_-\]\{11\}\$'\\)/);
});

test('Académie : catégories initiales insérées sans doublons', () => {
  for (const slug of ['initiation','tactique','strategie','ouvertures','finales','calcul','analyse','competition']) {
    assert.match(migration, new RegExp("'" + slug + "'"), slug);
  }
  assert.match(migration, /on conflict \\(slug\\) do nothing/i);
});
