export function normalizeRankingText(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr').trim();
}

export function filterRankingRows(rows, { query = '', country = '', position = 'all', movement = 'all' } = {}) {
  const term = normalizeRankingText(query);
  return rows.filter((row) => {
    if (term && !normalizeRankingText(row.searchText ?? [row.name, row.username, row.countryLabel, row.source, row.rank, row.rating, row.points].join(' ')).includes(term)) return false;
    if (country && row.country !== country) return false;
    if (position !== 'all' && Number(row.rank) > Number(position)) return false;
    const delta = row.positionChange;
    if (movement === 'up' && !(Number(delta) > 0)) return false;
    if (movement === 'down' && !(Number(delta) < 0)) return false;
    if (movement === 'same' && !(delta === 0)) return false;
    if (movement === 'new' && delta !== 'new') return false;
    return true;
  });
}

export function sortRankingRows(rows, sort = 'rating') {
  const valueFor = (row) => {
    if (sort === 'points') return row.points;
    if (sort === 'progression') return row.gain;
    if (sort === 'position') return row.rank == null ? null : -Number(row.rank);
    return row.rating;
  };
  return [...rows].sort((a, b) => {
    const av = valueFor(a), bv = valueFor(b);
    if (av == null && bv != null) return 1;
    if (av != null && bv == null) return -1;
    const delta = Number(bv ?? 0) - Number(av ?? 0);
    return delta || String(a.name ?? '').localeCompare(String(b.name ?? ''), 'fr');
  });
}

export function paginateRankingRows(rows, requestedPage = 1, pageSize = 25) {
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.max(1, Math.min(totalPages, Number(requestedPage) || 1));
  return { rows: rows.slice((page - 1) * pageSize, page * pageSize), page, pageSize, totalPages, total: rows.length };
}
