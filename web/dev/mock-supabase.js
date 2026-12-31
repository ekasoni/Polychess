// Faux client supabase-js pour tester l'interface hors ligne (aucune donnée réelle). Rôle choisi via window.__MOCK_ROLE : anon | player | admin.
(() => {
  const iso = (d) => new Date(Date.now() + d * 864e5).toISOString();
  const ME = '11111111-1111-1111-1111-111111111111';
  const P = (n, name, extra = {}) => ({ id: `00000000-0000-0000-0000-00000000000${n}`, user_id: null, display_name: name, first_name: name.split(' ')[0], last_name: name.split(' ')[1], country: 'RD Congo', photo: null, bio: 'Joueur du club.', category: 'Compétiteur', status: 'active', is_public: true, is_demo: false, joined_at: iso(-200), created_at: iso(-200), ...extra });
  const players = [P(1, 'Aline Mbuyi', { user_id: ME, category: 'Expert' }), P(2, 'Jonathan Kabeya'), P(3, 'Grace Ilunga', { category: 'Loisir' }), P(4, 'Patrick Lukusa', { is_demo: true })];
  const T = (id, name, status, extra = {}) => ({ id, slug: `t-${id}`, name, description: 'Un tournoi convivial.', image: null, venue: 'online', location: null, platform: 'lichess', category: 'blitz', format: 'arena', format_label: null, scope: 'interne', starts_at: iso(id * 3 - 4), duration_minutes: 90, max_participants: 32, min_rating: null, max_rating: null, rounds: null, registration_opens_at: iso(-5), registration_closes_at: iso(2), rules: 'Fair-play obligatoire.', rewards: 'Trophée du club.', status, external_id: id === 1 ? 'abc123' : null, external_url: id === 1 ? 'https://lichess.org/tournament/abc123' : null, rated_internally: true, created_at: iso(-10), registered: 3, waitlisted: 0, winner: null, ...extra });
  const D = {
    site_settings: [{ key: 'site_name', value: 'PolyChess Kinshasa' }, { key: 'tagline', value: 'Le club d\'échecs de la Faculté Polytechnique' }, { key: 'hero_title', value: 'Jouez. Progressez. Rivalisez.' }, { key: 'hero_subtitle', value: 'Tournois, classements Elo et vie du club.' }, { key: 'facebook_url', value: 'https://facebook.com/polychess' }],
    learning_paths: [{id:'22222222-2222-2222-2222-222222222222',title:'Tactique essentielle',slug:'tactique-essentielle',description:'Repérer les coups forcés.',level:'beginner',is_published:true}],
    lessons: [{id:'33333333-3333-3333-3333-333333333333',learning_path_id:'22222222-2222-2222-2222-222222222222',title:'La fourchette',content:'Cherchez les pièces alignées.',position:1,estimated_minutes:15,is_published:true}],
    exercises: [{id:'44444444-4444-4444-4444-444444444444',lesson_id:'33333333-3333-3333-3333-333333333333',title:'Une fourchette',fen:'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',theme:'Tactique',level:'beginner',difficulty:900,explanation:'Cherchez une attaque double.',is_published:true}],
    learning_profiles: [{user_id:ME,xp:45,learning_level:1,training_streak:3}],
    learning_badges: [{code:'first_exercise',name:'Premier exercice',description:'Premier exercice',icon:'♟'}],
    learning_user_badges: [], learning_lesson_completions: [], chess_analyses: [],
    players,
    external_accounts: [{ id: 1, player_id: players[0].id, platform: 'lichess', username: 'aline_m', status: 'verified', verified_at: iso(-30), last_checked_at: iso(-1), verification_code: null }, { id: 2, player_id: players[1].id, platform: 'chesscom', username: 'jkabeya', status: 'verified' }],
    latest_external_ratings: [{ account_id: 1, player_id: players[0].id, platform: 'lichess', category: 'blitz', rating: 1720, games: 340, provisional: false, best_rating: 1790 }, { account_id: 2, player_id: players[1].id, platform: 'chesscom', category: 'blitz', rating: 1550, games: 80, provisional: true, best_rating: 1600 }],
    rating_snapshots: Array.from({ length: 12 }, (_, i) => ({ player_id: players[0].id, category: 'blitz', ref_rating: 1650 + i * 6 + (i % 3) * 4, captured_at: iso(-60 + i * 5) })),
    player_reference_ratings: [{ player_id: players[0].id, category: 'blitz', rating: 1720, provisional: false }],
    player_eligibility: [{ player_id: players[0].id, eligible: false, reasons: ['Compte Chess.com non vérifié'] }],
    tournament_overview: [T(1, 'Arène du dimanche', 'registration_open'), T(2, 'Blitz de la Faculté', 'published'), T(3, 'Tournoi de rentrée', 'completed', { starts_at: iso(-20), winner: players[0].id }), T(4, 'Rapide au club', 'in_progress', { venue: 'in_person', platform: null, location: 'Salle B, Polytechnique', rated_internally: false })],
    registrations: [{ id: 1, tournament_id: 1, player_id: players[0].id, polyfun_status: 'registered', external_status: 'pending', rating_at_registration: 1720, username: 'aline_m' }, { id: 2, tournament_id: 1, player_id: players[1].id, polyfun_status: 'registered', external_status: 'confirmed', rating_at_registration: 1550, username: 'jkabeya' }],
    tournament_standings: [{ id: 1, tournament_id: 3, rank: 1, username: 'aline_m', player_id: players[0].id, score: 7, wins: 7, draws: 0, losses: 1, performance: 1810, source: 'lichess' }],
    tournament_games: [{ id: 1, tournament_id: 3, round: 1, white_username: 'aline_m', black_username: 'jkabeya', result: '1-0', status: 'confirmed', played_at: iso(-20), note: null }, { id: 2, tournament_id: 3, round: 2, white_username: 'jkabeya', black_username: 'aline_m', result: '1/2-1/2', status: 'pending', played_at: iso(-20), note: 'À vérifier' }],
    news: [{ id: 1, title: 'Ouverture de la saison', slug: 'ouverture-saison', content: 'Premier paragraphe.\n\nSecond paragraphe.', excerpt: 'La saison démarre.', image: null, category: 'Club', views: 12, is_published: true, published_at: iso(-3), created_at: iso(-3) }, { id: 2, title: 'Résultats du blitz', slug: 'resultats-blitz', content: 'Bravo à tous.', excerpt: null, image: null, category: null, views: 3, is_published: true, published_at: iso(-9), created_at: iso(-9) }],
    galleries: [{ id: 1, title: 'Tournoi de rentrée', description: 'Les photos.', cover: null, category: 'Tournoi', created_on: iso(-20) }], photos: [{ id: 1, gallery_id: 1, file: 'galleries/a.webp', caption: 'Ronde 1', sort_order: 0 }],
    sponsors: [{ id: 1, name: 'Café Kin', logo: null, website: 'https://example.org', description: null, category: null, sort_order: 0, is_active: true }],
    team_members: [{ id: 1, player_id: players[0].id, role_title: 'Présidente', bio: 'Fondatrice du club.', sort_order: 0 }],
    about_sections: [{ section: 'histoire', title: 'Notre histoire', content: 'Fondé par des passionnés.', image: null }, { section: 'valeurs', title: 'Nos valeurs', content: 'Respect, convivialité, progression.', image: null }],
    monthly_awards: [{ id: 1, month: '2026-11', award: 'mvp', category: 'blitz', player_id: players[0].id, value: 82.5, computed_at: iso(-15) }, { id: 2, month: '2026-11', award: 'progression', category: 'general', player_id: players[1].id, value: 64, computed_at: iso(-15) }],
    notifications: [{ id: 1, player_id: players[0].id, kind: 'tournament_new', title: 'Nouveau tournoi : Arène du dimanche', body: 'Lichess · blitz', created_at: iso(-1), read_at: null }],
    anomalies: [{ id: 1, kind: 'rating_jump', player_id: players[1].id, entity: 'account:2', details: { avant: 1400, apres: 1750 }, status: 'open', created_at: iso(-1), review_note: null }],
    sync_jobs: [{ id: 1, type: 'sync_account', platform: 'lichess', status: 'failed', attempts: 2, run_after: iso(0.01), last_error: 'HTTP 429', created_at: iso(-1), finished_at: null }],
    sync_logs: [{ id: 1, level: 'warn', platform: 'lichess', message: 'Limite atteinte', http_status: 429, created_at: iso(-1) }],
    audit_logs: [{ id: 1, actor: 'admin:x', action: 'tournament.transition', entity: 'tournament', entity_id: '1', reason: null, before: { status: 'draft' }, after: { status: 'published' }, created_at: iso(-1) }],
    app_settings: [{ key: 'elo_start', value: 1500, description: '' }, { key: 'elo_k_standard', value: 20 }, { key: 'mvp_weight_peak', value: 0.4 }],
    admins: [],
  };
  D.tournaments = D.tournament_overview;
  const role = () => window.__MOCK_ROLE ?? 'anon';
  const apiErr = (message) => ({ message, code: 'P0001' });

  class Q {
    constructor(table) { this.t = table; this.op = 'select'; this.f = []; this.ord = []; this.lim = null; this.cnt = false; this.head = false; this.payload = null; this.one = null; }
    select(cols, o = {}) { if (this.op === 'select') this.op = 'select'; this.cnt = !!o.count; this.head = !!o.head; return this; }
    insert(p) { this.op = 'insert'; this.payload = p; return this; } update(p) { this.op = 'update'; this.payload = p; return this; } upsert(p) { this.op = 'upsert'; this.payload = p; return this; } delete() { this.op = 'delete'; return this; }
    eq(c, v) { this.f.push((r) => String(r[c]) === String(v)); return this; } neq(c, v) { this.f.push((r) => r[c] !== v); return this; } in(c, vs) { this.f.push((r) => vs.includes(r[c])); return this; }
    is(c, v) { this.f.push((r) => (v === null ? r[c] == null : r[c] === v)); return this; } or() { return this; } ilike() { return this; } gte(c, v) { this.f.push((r) => r[c] >= v); return this; } lte(c, v) { this.f.push((r) => r[c] <= v); return this; }
    order(c, o = {}) { this.ord.push([c, o.ascending !== false]); return this; } limit(n) { this.lim = n; return this; } range(a, b) { this.lim = b + 1; return this; }
    single() { this.one = 'single'; return this; } maybeSingle() { this.one = 'maybe'; return this; }
    then(res, rej) { return Promise.resolve().then(() => this.run()).then(res, rej); }
    run() {
      const rows = D[this.t]; if (!rows) return { data: null, error: { message: `table inconnue ${this.t}`, code: '42P01' } };
      const match = (r) => this.f.every((f) => f(r));
      if (this.op === 'insert') { const arr = [].concat(this.payload).map((p, i) => ({ id: rows.length + i + 1, ...p })); rows.push(...arr); return { data: arr, error: null }; }
      if (this.op === 'upsert') return { data: [], error: null };
      if (this.op === 'update') { const hit = rows.filter(match); hit.forEach((r) => Object.assign(r, this.payload)); return { data: hit, error: null }; }
      if (this.op === 'delete') { const keep = rows.filter((r) => !match(r)); D[this.t] = keep; return { data: [], error: null }; }
      let out = rows.filter(match);
      for (const [c, asc] of [...this.ord].reverse()) out = [...out].sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1));
      const count = out.length; if (this.lim != null) out = out.slice(0, this.lim);
      if (this.head) return { data: null, error: null, count };
      if (this.one) return { data: out[0] ?? null, error: this.one === 'single' && !out[0] ? { message: 'not found', code: 'PGRST116' } : null, count };
      return { data: out, error: null, count: this.cnt ? count : null };
    }
  }
  const rpcs = {
    is_admin: () => role() === 'admin', my_player: () => (role() === 'anon' ? [] : [players[0]]), my_accounts: () => D.external_accounts.filter((a) => a.player_id === players[0].id).concat([{ id: 9, platform: 'chesscom', username: 'aline_cc', status: 'pending', verification_code: 'POLYCHESS-A1B2C3D4', last_error: null, last_checked_at: null }]),
    rankings: (a) => players.filter((p) => p.is_public).map((p, i) => ({ rank: i + 1, player_id: p.id, name: p.display_name, country: p.country, photo: null, is_demo: p.is_demo, rating: 1720 - i * 90, source: 'moyenne', provisional: i === 1, stale: false, games: 300 - i * 40, points: null, gain: a.p_scope === 'progression' ? 60 - i * 20 : null, qualified: true, eligible: true })),
    sync_overview: () => ({ jobs: { failed: 1 }, lastSuccess: { lichess: iso(-0.1) }, averageDurationMs: {}, errors24h: { lichess: 2 }, openAnomalies: 1, pendingGames: 1, queuedJobs: 0 }),
    admin_sync_now: () => 2, increment_news_views: () => null, export_backup: () => ({ tables: { players } }),
  };
  const calls = (window.__MOCK_CALLS = []);
  window.supabase = { createClient: () => ({
    from: (t) => new Q(t),
    rpc: (name, args) => { calls.push([name, args]); return Promise.resolve().then(() => (name in rpcs ? { data: rpcs[name](args ?? {}), error: null } : { data: { ok: true }, error: null })); },
    auth: {
      getSession: async () => ({ data: { session: role() === 'anon' ? null : { access_token: 'x', user: { id: ME, email: 'aline@example.org', user_metadata: { display_name: 'Aline Mbuyi' } } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => { window.__MOCK_ROLE = 'anon'; return { error: null }; },
      signInWithPassword: async ({ password }) => (password === 'bon-mot-de-passe' ? (window.__MOCK_ROLE = 'player', { data: {}, error: null }) : { data: null, error: { message: 'Invalid login credentials' } }),
      signUp: async () => ({ data: { session: null }, error: null }), signInWithOtp: async () => ({ error: null }), resetPasswordForEmail: async () => ({ error: null }),
    },
    storage: { from: () => ({ upload: async () => ({ error: null }) }) },
  }) };
})();
