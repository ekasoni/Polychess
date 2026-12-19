import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { archiveGallery } from '../web/js/pages/gallery-archive.js';

const root = new URL('../web/', import.meta.url);

test('l’album Bingane 2025 contient des photos locales avec légendes accessibles', async () => {
  assert.equal(archiveGallery.id, 'archive-bingane-2025');
  assert.match(archiveGallery.title, /Bingane 2025/);
  assert.equal(archiveGallery.photos.length, 21);
  assert.match(archiveGallery.description, /23 août au 4 octobre 2025/);

  const sources = new Set();
  for (const photo of archiveGallery.photos) {
    assert.ok(photo.caption.trim().length > 20, `Légende trop courte : ${photo.src}`);
    assert.ok(photo.src.startsWith('/assets/gallery-bingane-2025/'));
    assert.ok(!sources.has(photo.src), `Source dupliquée : ${photo.src}`);
    sources.add(photo.src);
    await access(fileURLToPath(new URL(`.${photo.src}`, root)));
  }
});
