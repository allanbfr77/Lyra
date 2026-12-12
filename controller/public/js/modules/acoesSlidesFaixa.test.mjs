import test from 'node:test';
import assert from 'node:assert/strict';
import {
  duplicarEstrofeNoIndice,
  excluirEstrofesNosIndices,
  normalizarIndicesExclusao,
  criarSelecaoSlides,
  remapearIndicesAposExclusao,
  remapearIndicesAposDuplicar,
  moverEstrofes,
} from './acoesSlidesFaixa.js';

test('duplicar: cópia imediatamente à direita, original intacto', () => {
  const orig = ['A', '<b>B</b>\n[c]x', 'C'];
  const r = duplicarEstrofeNoIndice(orig, 1, 0);
  assert.deepEqual(r.estrofes, ['A', '<b>B</b>\n[c]x', '<b>B</b>\n[c]x', 'C']);
  assert.equal(r.indiceCopia, 2);
  assert.deepEqual(orig, ['A', '<b>B</b>\n[c]x', 'C']);
});

test('duplicar: slide ativo acompanha o conteúdo (incluindo o preto final)', () => {
  assert.equal(duplicarEstrofeNoIndice(['A', 'B', 'C'], 1, 0).estrofeAtiva, 0);
  assert.equal(duplicarEstrofeNoIndice(['A', 'B', 'C'], 1, 1).estrofeAtiva, 1);
  assert.equal(duplicarEstrofeNoIndice(['A', 'B', 'C'], 1, 2).estrofeAtiva, 3);
  assert.equal(duplicarEstrofeNoIndice(['A', 'B', 'C'], 2, 3).estrofeAtiva, 4);
  assert.equal(duplicarEstrofeNoIndice(['A', 'B', 'C'], 2, 2).estrofes.length, 4);
});

test('duplicar: índice inválido devolve null', () => {
  assert.equal(duplicarEstrofeNoIndice(['A'], 1, 0), null);
  assert.equal(duplicarEstrofeNoIndice(['A'], -1, 0), null);
  assert.equal(duplicarEstrofeNoIndice(null, 0, 0), null);
});

test('normalizarIndicesExclusao: únicos, válidos e ordenados', () => {
  assert.deepEqual(normalizarIndicesExclusao([3, 1, 1, 9, -1, 'x', 2.5], 4), [1, 3]);
});

test('excluir um slide: mantém a regra antiga do slide ativo', () => {
  const r = excluirEstrofesNosIndices(['A', 'B', 'C'], [1], 1);
  assert.deepEqual(r.estrofes, ['A', 'C']);
  assert.equal(r.estrofeAtiva, 0);
  assert.equal(excluirEstrofesNosIndices(['A', 'B', 'C'], [1], 2).estrofeAtiva, 1);
  assert.equal(excluirEstrofesNosIndices(['A', 'B', 'C'], [1], 0).estrofeAtiva, 0);
  assert.equal(excluirEstrofesNosIndices(['A', 'B', 'C'], [0], 0).estrofeAtiva, 0);
});

test('excluir vários: ativo removido vai ao anterior restante; preto continua preto', () => {
  const est = ['A', 'B', 'C', 'D', 'E'];
  let r = excluirEstrofesNosIndices(est, [1, 3], 3);
  assert.deepEqual(r.estrofes, ['A', 'C', 'E']);
  assert.equal(r.estrofeAtiva, 1);
  r = excluirEstrofesNosIndices(est, [1, 3], 4);
  assert.equal(r.estrofeAtiva, 2);
  r = excluirEstrofesNosIndices(est, [0, 1], 1);
  assert.equal(r.estrofeAtiva, 0);
  r = excluirEstrofesNosIndices(est, [3, 4], 4);
  assert.equal(r.estrofeAtiva, 2);
  r = excluirEstrofesNosIndices(est, [0, 2], 5);
  assert.equal(r.estrofeAtiva, 3);
  assert.deepEqual(est, ['A', 'B', 'C', 'D', 'E']);
});

test('excluir: não deixa a música sem estrofes; nada a excluir devolve null', () => {
  assert.equal(excluirEstrofesNosIndices(['A', 'B'], [0, 1], 0), null);
  assert.equal(excluirEstrofesNosIndices(['A'], [0], 0), null);
  assert.equal(excluirEstrofesNosIndices(['A', 'B'], [], 0), null);
  assert.equal(excluirEstrofesNosIndices(['A', 'B'], [7], 0), null);
});

test('seleção: ativar, alternar, sair', () => {
  const s = criarSelecaoSlides();
  assert.equal(s.estaAtiva(), false);
  assert.equal(s.alternar(0), false);
  s.ativar('7|', 5, 2);
  assert.equal(s.estaAtiva(), true);
  assert.deepEqual(s.indices(), [2]);
  assert.equal(s.alternar(4), true);
  assert.equal(s.alternar(0), true);
  assert.deepEqual(s.indices(), [0, 2, 4]);
  assert.equal(s.alternar(2), false);
  assert.deepEqual(s.indices(), [0, 4]);
  assert.equal(s.alternar(5), false);
  assert.equal(s.tamanho(), 2);
  s.sair();
  assert.equal(s.estaAtiva(), false);
  assert.equal(s.tamanho(), 0);
});

test('seleção: cai quando a música ou o total mudam por fora', () => {
  const s = criarSelecaoSlides();
  s.ativar('7|', 5, 1);
  assert.equal(s.sincronizar('7|', 5), true);
  assert.equal(s.sincronizar('7|', 6), false);
  assert.equal(s.estaAtiva(), false);
  s.ativar('7|', 5, 1);
  assert.equal(s.sincronizar('8|', 5), false);
  assert.equal(s.estaAtiva(), false);
});

test('seleção: redefinirTotal após alteração da própria faixa', () => {
  const s = criarSelecaoSlides();
  s.ativar('7|', 5, 1);
  s.alternar(3);
  s.redefinirTotal(6, remapearIndicesAposDuplicar(s.indices(), 2));
  assert.deepEqual(s.indices(), [1, 4]);
  assert.equal(s.sincronizar('7|', 6), true);
});

test('remapear índices após exclusão e duplicação', () => {
  assert.deepEqual(remapearIndicesAposExclusao([0, 2, 4, 5], [2, 3]), [0, 2, 3]);
  assert.deepEqual(remapearIndicesAposDuplicar([0, 1, 2], 1), [0, 2, 3]);
});

test('seleção: rechavear mantém a seleção quando a música volta do servidor como outro objeto', () => {
  const s = criarSelecaoSlides();
  const a = { id: 1 };
  const b = { id: 1 };
  s.ativar(a, 4, 2);
  s.rechavear(b);
  assert.equal(s.sincronizar(b, 4), true);
  assert.deepEqual(s.indices(), [2]);
  assert.equal(s.sincronizar(a, 4), false);
});

test('seleção: Shift+clique acrescenta o intervalo a partir da âncora', () => {
  const s = criarSelecaoSlides();
  s.ativar('m', 10, 2);
  s.selecionarIntervalo(5);
  assert.deepEqual(s.indices(), [2, 3, 4, 5]);
  assert.equal(s.ancora(), 2);
  s.alternar(8);
  s.selecionarIntervalo(6);
  assert.deepEqual(s.indices(), [2, 3, 4, 5, 6, 7, 8]);
  s.selecionarIntervalo(99);
  assert.deepEqual(s.indices(), [2, 3, 4, 5, 6, 7, 8]);
});

test('seleção: intervalo para trás e sem âncora', () => {
  const s = criarSelecaoSlides();
  s.ativar('m', 6);
  assert.equal(s.ancora(), null);
  s.selecionarIntervalo(3);
  assert.deepEqual(s.indices(), [3]);
  assert.equal(s.ancora(), 3);
  s.selecionarIntervalo(0);
  assert.deepEqual(s.indices(), [0, 1, 2, 3]);
});

test('seleção: selecionar todos e sair limpam/preenchem tudo', () => {
  const s = criarSelecaoSlides();
  s.selecionarTodos();
  assert.equal(s.tamanho(), 0);
  s.ativar('m', 4);
  s.selecionarTodos();
  assert.deepEqual(s.indices(), [0, 1, 2, 3]);
  s.sair();
  assert.equal(s.tamanho(), 0);
  assert.equal(s.ancora(), null);
});

test('mover: slide individual para frente e para trás', () => {
  const est = ['A', 'B', 'C', 'D', 'E'];
  let r = moverEstrofes(est, [1], 4, 0);
  assert.deepEqual(r.estrofes, ['A', 'C', 'D', 'B', 'E']);
  assert.deepEqual(r.novosIndices, [3]);
  r = moverEstrofes(est, [3], 0, 0);
  assert.deepEqual(r.estrofes, ['D', 'A', 'B', 'C', 'E']);
  r = moverEstrofes(est, [0], 5, 0);
  assert.deepEqual(r.estrofes, ['B', 'C', 'D', 'E', 'A']);
  assert.deepEqual(est, ['A', 'B', 'C', 'D', 'E']);
});

test('mover: grupo não contíguo vai junto e preserva a ordem relativa', () => {
  const est = ['A', 'B', 'C', 'D', 'E', 'F'];
  let r = moverEstrofes(est, [4, 1], 0, 0);
  assert.deepEqual(r.estrofes, ['B', 'E', 'A', 'C', 'D', 'F']);
  assert.deepEqual(r.novosIndices, [0, 1]);
  r = moverEstrofes(est, [0, 2], 6, 0);
  assert.deepEqual(r.estrofes, ['B', 'D', 'E', 'F', 'A', 'C']);
  assert.deepEqual(r.novosIndices, [4, 5]);
  r = moverEstrofes(est, [0, 5], 3, 0);
  assert.deepEqual(r.estrofes, ['B', 'C', 'A', 'F', 'D', 'E']);
});

test('mover: conteúdo intacto, nada duplicado nem perdido', () => {
  const est = ['<b>A</b>\n[[x]]', 'B', 'C', 'D'];
  const r = moverEstrofes(est, [0, 2], 4, 0);
  assert.deepEqual([...r.estrofes].sort(), [...est].sort());
  assert.equal(r.estrofes.length, est.length);
});

test('mover: soltar no próprio lugar é não-movimento', () => {
  const est = ['A', 'B', 'C', 'D'];
  assert.equal(moverEstrofes(est, [1], 1, 0), null);
  assert.equal(moverEstrofes(est, [1], 2, 0), null);
  assert.equal(moverEstrofes(est, [1, 2], 3, 0), null);
  assert.equal(moverEstrofes(est, [1, 2], 2, 0), null);
  assert.equal(moverEstrofes(est, [], 0, 0), null);
  assert.equal(moverEstrofes(est, [1], 9, 0), null);
});

test('mover: slide ativo acompanha o conteúdo; preto continua preto', () => {
  const est = ['A', 'B', 'C', 'D'];
  assert.equal(moverEstrofes(est, [1], 4, 1).estrofeAtiva, 3);
  assert.equal(moverEstrofes(est, [1], 4, 2).estrofeAtiva, 1);
  assert.equal(moverEstrofes(est, [1], 4, 0).estrofeAtiva, 0);
  assert.equal(moverEstrofes(est, [3], 0, 2).estrofeAtiva, 3);
  assert.equal(moverEstrofes(est, [0], 4, 4).estrofeAtiva, 4);
});
