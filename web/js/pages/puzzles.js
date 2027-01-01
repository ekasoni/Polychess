import { Chess } from '../vendor/chess.js';
import { createChessBoard } from '../chess-board.js';
import { START_FEN } from '../analysis-model.js';
import { h } from '../ui.js';

const THEMES = [
  ['mix', 'Tous les thèmes'],
  ['fork', 'Fourchettes'],
  ['pin', 'Clouages'],
  ['skewer', 'Enfilades'],
  ['mateIn1', 'Mat en 1'],
  ['mateIn2', 'Mat en 2'],
  ['endgame', 'Finales'],
];
const DIFFICULTIES = [['easier', 'Plus facile'], ['normal', 'Équilibrée'], ['harder', 'Plus difficile']];
const sessionResults = new Map();

const moveFromUci = (uci) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length > 4 ? { promotion: uci[4] } : {}) });

function puzzleStartFen(puzzle, gameData) {
  if (puzzle.fen) return puzzle.fen;
  if (typeof gameData?.pgn !== 'string') throw new Error('Le puzzle ne peut pas être affiché pour le moment.');
  const source = new Chess();
  source.loadPgn(gameData.pgn, { strict: false });
  const history = source.history({ verbose: true });
  const ply = Math.max(0, Math.min(Number(puzzle.initialPly) || 0, history.length));
  return ply ? history[ply - 1].after : START_FEN;
}

export default function puzzles() {
  const root = h('div', { class: 'wrap section academy-page puzzles-page' });
  root.append(
    h('header', { class: 'page-head' },
      h('span', { class: 'academy-kicker' }, 'POLYCHESS · ENTRAÎNEMENT'),
      h('h1', 'Puzzles d’échecs'),
      h('p', 'Entraînez votre vision tactique avec des positions servies en direct par Lichess.'),
    ),
    h('nav', { class: 'academy-tabs', 'aria-label': 'Académie' },
      h('a', { href: '#/academie' }, 'Académie'),
      h('a', { href: '#/academie/puzzles', 'aria-current': 'page' }, 'Puzzles'),
      h('a', { href: '#/academie/videos' }, 'Vidéothèque'),
      h('a', { href: '#/academie/parcours' }, 'Parcours'),
      h('a', { href: '#/academie/exercices' }, 'Exercices'),
    ),
  );

  const theme = h('select', { 'aria-label': 'Thème du puzzle' }, THEMES.map(([value, label]) => h('option', { value }, label)));
  const difficulty = h('select', { 'aria-label': 'Difficulté du puzzle' }, DIFFICULTIES.map(([value, label]) => h('option', { value, selected: value === 'normal' }, label)));
  const promotion = h('select', { 'aria-label': 'Pièce de promotion du pion' }, [['q', 'Dame'], ['r', 'Tour'], ['b', 'Fou'], ['n', 'Cavalier']].map(([value, label]) => h('option', { value }, label)));
  const status = h('p', { class: 'analysis-status', role: 'status', 'aria-live': 'polite' }, 'Chargement du puzzle du jour…');
  const meta = h('p', { class: 'puzzle-meta dim small' });
  const boardHost = h('div', { class: 'puzzle-board-host' });
  const source = h('p', { class: 'puzzle-source small' });
  const results = h('p', { class: 'puzzle-results dim small', 'aria-live': 'polite' }, 'Les résultats de cette visite apparaîtront après votre première tentative. Ils ne sont pas synchronisés avec un compte.');
  const dailyButton = h('button', { class: 'btn ghost', type: 'button' }, 'Puzzle du jour');
  const nextButton = h('button', { class: 'btn', type: 'button' }, 'Puzzle suivant');
  const retryButton = h('button', { class: 'btn ghost', type: 'button', disabled: true }, 'Recommencer');
  const solutionButton = h('button', { class: 'btn ghost', type: 'button', disabled: true }, 'Voir la solution');
  const controls = h('div', { class: 'puzzle-controls' },
    h('label', { class: 'field' }, h('span', 'Thème'), theme),
    h('label', { class: 'field' }, h('span', 'Difficulté'), difficulty),
    dailyButton, nextButton, retryButton, solutionButton,
  );
  const panel = h('section', { class: 'panel puzzle-panel', 'aria-label': 'Zone de résolution' },
    h('div', { class: 'puzzle-board-column' }, boardHost),
    h('div', { class: 'puzzle-copy' }, h('h2', 'Trouvez le meilleur coup'), status, meta,
      h('details', { class: 'puzzle-promotion' }, h('summary', 'Promotion de pion'), h('label', { class: 'field' }, h('span', 'Choisir une pièce'), promotion)), source),
  );
  root.append(controls, panel, results);

  let puzzle = null;
  let game = null;
  let board = null;
  let startFen = null;
  let solutionIndex = 0;
  let madeMistake = false;
  let finished = true;
  let requestId = 0;

  function renderResults() {
    if (!sessionResults.size) {
      results.textContent = 'Les résultats de cette visite apparaîtront après votre première tentative. Ils ne sont pas synchronisés avec un compte.';
      return;
    }
    const firstTry = [...sessionResults.values()].filter(Boolean).length;
    results.textContent = `Cette visite : ${sessionResults.size} puzzle(s) tenté(s), ${firstTry} réussi(s) du premier coup. Résultats conservés uniquement dans cette page, sans synchronisation avec un compte.`;
  }

  function countAttempt(firstTry) {
    if (!puzzle || sessionResults.has(puzzle.id)) return;
    sessionResults.set(puzzle.id, Boolean(firstTry));
    renderResults();
  }

  function setControlsBusy(busy) {
    theme.disabled = busy;
    difficulty.disabled = busy;
    dailyButton.disabled = busy;
    nextButton.disabled = busy;
    retryButton.disabled = busy || !puzzle;
    solutionButton.disabled = busy || !puzzle || finished;
  }

  function resetPuzzle() {
    if (!puzzle || !startFen) return;
    game = new Chess(startFen);
    solutionIndex = 0;
    madeMistake = false;
    finished = false;
    board.setFlipped(game.turn() === 'b');
    status.textContent = `Trait aux ${game.turn() === 'w' ? 'Blancs' : 'Noirs'} : trouvez la combinaison.`;
    setControlsBusy(false);
  }

  function completePuzzle() {
    finished = true;
    countAttempt(!madeMistake);
    status.textContent = 'Puzzle résolu. Bien joué.';
    setControlsBusy(false);
    board?.refresh();
  }

  function handleMove(move) {
    if (!puzzle || !game) return;
    if (finished) {
      game.undo();
      board?.refresh();
      return;
    }
    const played = move.from + move.to + (move.promotion || '');
    const expected = puzzle.solution[solutionIndex];
    if (played !== expected) {
      game.undo();
      madeMistake = true;
      countAttempt(false);
      status.textContent = 'Ce coup ne correspond pas à la solution. Essayez un autre coup.';
      board.refresh();
      return;
    }

    solutionIndex += 1;
    if (solutionIndex >= puzzle.solution.length) return completePuzzle();

    try {
      game.move(moveFromUci(puzzle.solution[solutionIndex]));
      solutionIndex += 1;
    } catch {
      finished = true;
      status.textContent = 'La suite du puzzle n’a pas pu être chargée correctement. Essayez un autre puzzle.';
      setControlsBusy(false);
      board.refresh();
      return;
    }

    if (solutionIndex >= puzzle.solution.length) return completePuzzle();
    status.textContent = 'Bonne réponse. À vous de continuer.';
    board.refresh();
  }

  async function loadPuzzle(kind) {
    const mine = ++requestId;
    finished = true;
    puzzle = null;
    board = null;
    game = null;
    startFen = null;
    boardHost.replaceChildren();
    meta.textContent = '';
    source.replaceChildren();
    status.textContent = 'Chargement du puzzle Lichess…';
    setControlsBusy(true);

    const url = new URL(`https://lichess.org/api/puzzle/${kind}`);
    if (kind === 'next') {
      url.searchParams.set('angle', theme.value);
      url.searchParams.set('difficulty', difficulty.value);
    }

    try {
      const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (mine !== requestId) return;
      if (response.status === 429) throw new Error('Lichess limite temporairement les demandes. Réessayez dans un instant.');
      if (!response.ok) throw new Error('Le service de puzzles Lichess est momentanément indisponible.');
      const payload = await response.json();
      if (mine !== requestId) return;
      if (!payload?.puzzle?.id || !Array.isArray(payload.puzzle.solution) || !payload.puzzle.solution.length) {
        throw new Error('Lichess n’a pas fourni de puzzle exploitable. Réessayez.');
      }

      const nextPuzzle = payload.puzzle;
      const nextFen = puzzleStartFen(nextPuzzle, payload.game);
      const nextGame = new Chess(nextFen);
      puzzle = nextPuzzle;
      startFen = nextFen;
      game = nextGame;
      solutionIndex = 0;
      madeMistake = false;
      finished = false;
      board = createChessBoard({ getGame: () => game, flipped: game.turn() === 'b', getPromotion: () => promotion.value, onMove: handleMove });
      boardHost.replaceChildren(board.element);

      const rating = Number.isFinite(Number(puzzle.rating)) ? new Intl.NumberFormat('fr-FR').format(puzzle.rating) : null;
      const plays = Number.isFinite(Number(puzzle.plays)) ? new Intl.NumberFormat('fr-FR').format(puzzle.plays) : null;
      meta.textContent = [rating ? `Niveau Lichess : ${rating}` : null, plays ? `${plays} parties enregistrées sur Lichess` : null, ...(Array.isArray(puzzle.themes) ? puzzle.themes.slice(0, 3) : [])].filter(Boolean).join(' · ');
      source.append(h('a', { href: `https://lichess.org/training/${encodeURIComponent(puzzle.id)}`, target: '_blank', rel: 'noopener noreferrer' }, 'Voir ce puzzle sur Lichess ↗'));
      status.textContent = `Trait aux ${game.turn() === 'w' ? 'Blancs' : 'Noirs'} : trouvez la combinaison.`;
      setControlsBusy(false);
    } catch (error) {
      if (mine !== requestId) return;
      const knownMessages = new Set([
        'Lichess limite temporairement les demandes. Réessayez dans un instant.',
        'Le service de puzzles Lichess est momentanément indisponible.',
        'Lichess n’a pas fourni de puzzle exploitable. Réessayez.',
        'Le puzzle ne peut pas être affiché pour le moment.',
      ]);
      const message = error instanceof TypeError
        ? 'Connexion à Lichess impossible. Vérifiez votre connexion puis réessayez.'
        : knownMessages.has(error?.message) ? error.message : 'Le puzzle ne peut pas être chargé pour le moment. Réessayez dans un instant.';
      puzzle = null;
      game = null;
      board = null;
      startFen = null;
      status.textContent = message;
      setControlsBusy(false);
      retryButton.disabled = true;
      solutionButton.disabled = true;
    }
  }

  function showSolution() {
    if (!puzzle || finished) return;
    const copy = new Chess(game.fen());
    const san = [];
    try {
      for (const uci of puzzle.solution.slice(solutionIndex)) san.push(copy.move(moveFromUci(uci)).san);
      countAttempt(false);
      finished = true;
      status.textContent = `Solution : ${san.join(' ')}`;
      setControlsBusy(false);
    } catch {
      status.textContent = 'La solution complète n’est pas disponible pour cette position.';
    }
  }

  dailyButton.addEventListener('click', () => loadPuzzle('daily'));
  nextButton.addEventListener('click', () => loadPuzzle('next'));
  retryButton.addEventListener('click', resetPuzzle);
  solutionButton.addEventListener('click', showSolution);
  renderResults();
  loadPuzzle('daily');
  return root;
}
