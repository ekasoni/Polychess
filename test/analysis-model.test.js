import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../web/js/vendor/chess.js';
import { parsePgn, validateFen, classifyMove, scoreToCentipawns } from '../web/js/analysis-model.js';
import { parseUciInfo } from '../web/js/stockfish.js';

class MockWorker {
  listeners={};commands=[];
  addEventListener(type,fn){this.listeners[type]=fn;}
  postMessage(command){this.commands.push(command);queueMicrotask(()=>{
    if(command==='uci')this.listeners.message?.({data:'uciok'});
    else if(command==='isready')this.listeners.message?.({data:'readyok'});
    else if(command.startsWith('go ')){this.listeners.message?.({data:'info depth 8 multipv 1 score cp 24 pv e2e4'});this.listeners.message?.({data:'bestmove e2e4'});}
    else if(command==='stop')this.listeners.message?.({data:'bestmove e2e4'});
  });}
  terminate(){this.terminated=true;}
}

test('PGN import preserves legal half-moves and FEN positions',()=>{
  const game=parsePgn('[Event "Test"]\n[White "A"]\n[Black "B"]\n\n1. e4 e5 2. Nf3 Nc6 *');
  assert.equal(game.moves.length,4);
  assert.equal(game.moves[0].uci,'e2e4');
  assert.equal(game.moves[3].san,'Nc6');
  assert.equal(new Chess(game.positions.at(-1)).turn(),'w');
});

test('FEN validation rejects malformed positions and normalizes valid ones',()=>{
  assert.equal(validateFen('8/8/8/8/8/8/8/K6k w - - 0 1'),'8/8/8/8/8/8/8/K6k w - - 0 1');
  assert.throws(()=>validateFen('not a fen'));
});

test('move classification is based on chance loss from the mover perspective',()=>{
  assert.equal(classifyMove(0,0,'w').label,'Excellent');
  assert.equal(classifyMove(0,0,'w','e2e4','e2e4').label,'Meilleur coup');
  assert.equal(classifyMove(0,-25,'w').label,'Bon coup');
  assert.ok(classifyMove(0,-25,'w').accuracy>80);
  assert.equal(classifyMove(500,-500,'w').label,'Gaffe');
  assert.equal(classifyMove(-500,500,'b').label,'Gaffe');
});

test('Stockfish UCI score parsing supports centipawns, mate and multi-PV',()=>{
  assert.deepEqual(parseUciInfo('info depth 12 multipv 2 score cp -35 nodes 99 pv e2e4 e7e5'),{depth:12,multipv:2,score:{type:'cp',value:-35},pv:['e2e4','e7e5']});
  assert.deepEqual(parseUciInfo('info depth 9 score mate -3 pv h2h1q'),{depth:9,multipv:1,score:{type:'mate',value:-3},pv:['h2h1q']});
  assert.equal(scoreToCentipawns({type:'mate',value:2}),9980);
});

test('Stockfish worker initializes UCI, bounds settings and returns the real UCI best move',async()=>{
  const {StockfishClient}=await import('../web/js/stockfish.js');
  const client=new StockfishClient({WorkerClass:MockWorker});
  const result=await client.analyze('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',{milliseconds:10000,multiPV:5,skill:40});
  assert.equal(result.bestmove,'e2e4');
  assert.equal(result.lines[0].score.value,24);
  assert.ok(client.worker.commands.includes('setoption name Threads value 1'));
  assert.ok(client.worker.commands.includes('setoption name Hash value 32'));
  assert.ok(client.worker.commands.includes('setoption name MultiPV value 3'));
  assert.ok(client.worker.commands.includes('setoption name Skill Level value 20'));
  assert.ok(client.worker.commands.includes('go movetime 8000'));
  client.destroy();
});

test('install script pins the genuine Stockfish build and verifies both binary assets',async()=>{
  const {readFile}=await import('node:fs/promises');
  const script=await readFile(new URL('../scripts/fetch-web-engines.mjs',import.meta.url),'utf8');
  assert.match(script,/stockfish@18\.0\.8/);
  assert.match(script,/5243fd9b276cab7dfe3ad1d43ab9ead73568fac76468c614242977a210c4a391/);
  assert.match(script,/a8fbc05ec6920b56d7485826dcb02c5ffd2826bcbf751cf973046f237a9096f1/);
});
