-- Stockage des images (photos des membres, actualités, galeries, logos). Bucket public en lecture ;
-- écriture : administrateurs partout, joueurs uniquement dans leur dossier avatars/<identifiant>/.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 5242880, array['image/jpeg','image/png','image/webp','image/gif','image/avif'])
on conflict (id) do update set public = true, file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/avif'];

create policy "media lecture publique" on storage.objects for select to anon, authenticated using (bucket_id = 'media');
create policy "media ajout" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (public.is_admin() or name like 'avatars/' || auth.uid()::text || '/%'));
create policy "media modification" on storage.objects for update to authenticated
  using (bucket_id = 'media' and (public.is_admin() or name like 'avatars/' || auth.uid()::text || '/%'));
create policy "media suppression" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (public.is_admin() or name like 'avatars/' || auth.uid()::text || '/%'));
