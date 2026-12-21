-- La capture se fait au début de chaque mois, après le calcul des récompenses mensuelles.
-- La fonction ne lit que les relevés/événements datés avant la fin du mois archivé.
select cron.schedule(
  'polychess-monthly-ranking-snapshot',
  '0 3 1 * *',
  $$select public.capture_monthly_ranking_snapshots((date_trunc('month', now() at time zone 'UTC') - interval '1 month')::date)$$
);
