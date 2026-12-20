// Configuration publique fournie par le serveur : aucun secret Neon n'est exposé au navigateur.
const response = await fetch('/api/config', { cache: 'no-store' });
if (!response.ok) throw new Error('Configuration PolyChess indisponible. Vérifiez les variables Neon sur le serveur.');
const runtime = await response.json();

export const NEON_DATABASE_URL = String(runtime.neonDatabaseUrl || '').replace(/\/$/, '');
export const MEDIA_PUBLIC_BASE = String(runtime.mediaPublicBase || '').replace(/\/$/, '');
export const LEGACY_MEDIA_PUBLIC_BASE = String(runtime.legacyMediaPublicBase || '').replace(/\/$/, '');

if (!NEON_DATABASE_URL) throw new Error('NEON_DATABASE_URL n’est pas configurée sur le serveur.');
