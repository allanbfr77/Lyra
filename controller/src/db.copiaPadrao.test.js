'use strict';

/**
 * Original imutável + cópia editável.
 *
 * Regra coberta aqui: toda música cadastrada nasce com **duas** linhas — o
 * ORIGINAL (`is_immutable = 1`, nunca alterado) e uma CÓPIA filha idêntica, que
 * é a versão aberta por padrão no controlador. Músicas antigas, que só têm o
 * original, ganham a cópia na primeira abertura (`garantirCopiaPadraoNoDb`).
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Mesmo driver do `db.duplicidade.test.js`: sempre `better-sqlite3`, procurado em
 * ordem no controlador, na raiz e no servidor, e validado antes de ser usado.
 * Sem fallback para `node:sqlite` (não tem `pragma` nem `transaction`); se nenhum
 * candidato carregar, o teste falha com a lista de tentativas.
 */
function carregarDriverSqlite() {
  const raizRepo = path.resolve(__dirname, '..', '..');
  const candidatos = [
    ['controlador', path.join(raizRepo, 'controller')],
    ['raiz', raizRepo],
    ['servidor', path.join(raizRepo, 'server')],
  ];
  const falhas = [];
  for (const [rotulo, base] of candidatos) {
    const pasta = path.join(base, 'node_modules', 'better-sqlite3');
    try {
      const Driver = require(pasta);
      new Driver(':memory:').close();
      return Driver;
    } catch (e) {
      falhas.push(`  - ${rotulo} (${pasta}): ${String((e && e.message) || e).split('\n')[0]}`);
    }
  }
  throw new Error(
    `Nenhum better-sqlite3 compatível com este Node (${process.version}, ABI ${process.versions.modules}) foi encontrado.\n` +
      `Tentativas:\n${falhas.join('\n')}\n` +
      'Instale as dependências e/ou recompile o módulo para este Node (ex.: "npm rebuild better-sqlite3 --build-from-source=false" na pasta do candidato).'
  );
}

const Database = carregarDriverSqlite();
const {
  initControllerDatabase,
  getDb,
  inserirMusicaUsuario,
  criarMusicaUsuarioNoDb,
  importarMusicaUsuarioNoDb,
  garantirCopiaPadraoNoDb,
  obterCopiaPadraoDoRoot,
  atualizarMusicaNoDb,
  listarVersoesPorRootId,
  criarVersaoMusicaNoDb,
  atualizarRotuloVersaoNoDb,
  existeRotuloVersaoNaFamilia,
  ERRO_ROTULO_DUPLICADO,
} = require('./db');

function criarPathsTemporarios() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyra-copia-'));
  return {
    dir,
    dbPathNew: () => path.join(dir, 'lyra.db'),
    dbPathLegacy: () => path.join(dir, 'legacy.db'),
    dbPathLegacyInvb: () => path.join(dir, 'legacy-invb.db'),
    catalogPath: () => path.join(dir, 'catalog.db'),
    catalogBundledDbPath: () => path.join(dir, 'catalog-bundled.db'),
  };
}

function bancoLimpo() {
  initControllerDatabase(criarPathsTemporarios(), Database);
  getDb().prepare('DELETE FROM musicas').run();
  return getDb();
}

/** Música «antiga»: só o original, sem cópia — como o banco era antes. */
function semearSoOriginal(db, titulo, artista, estrofes = ['Estrofe 1']) {
  const info = db
    .prepare('INSERT INTO musicas (titulo, artista, estrofes, is_immutable) VALUES (?, ?, ?, 1)')
    .run(titulo, artista, JSON.stringify(estrofes));
  const id = Number(info.lastInsertRowid);
  db.prepare('UPDATE musicas SET root_id = ?, parent_id = NULL WHERE id = ?').run(id, id);
  return id;
}

test('inserir música cria original imutável e cópia editável', () => {
  const db = bancoLimpo();
  const r = inserirMusicaUsuario('Grande é o Senhor', 'Ministério', ['Estrofe A', 'Estrofe B']);

  assert.strictEqual(r.ok, true);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM musicas').get().c, 2);

  const original = db.prepare('SELECT * FROM musicas WHERE id = ?').get(r.id);
  assert.strictEqual(original.is_immutable, 1);
  assert.strictEqual(original.parent_id, null);
  assert.strictEqual(Number(original.root_id), Number(r.id));

  assert.ok(Number.isFinite(Number(r.copiaId)), 'deveria devolver o id da cópia');
  const copia = db.prepare('SELECT * FROM musicas WHERE id = ?').get(r.copiaId);
  assert.strictEqual(copia.is_immutable, 0);
  assert.strictEqual(Number(copia.parent_id), Number(r.id));
  assert.strictEqual(Number(copia.root_id), Number(r.id));
  assert.strictEqual(copia.rotulo, 'Cópia');
  // Conteúdo idêntico ao do original no momento do cadastro.
  assert.strictEqual(copia.titulo, original.titulo);
  assert.strictEqual(copia.artista, original.artista);
  assert.strictEqual(copia.estrofes, original.estrofes);
});

test('cadastro manual e importação também nascem com a cópia', () => {
  bancoLimpo();
  const manual = criarMusicaUsuarioNoDb('Nova Manual', 'Autor', ['Letra'], {
    aoDuplicar: 'perguntar',
  });
  assert.strictEqual(manual.ok, true);
  assert.ok(Number.isFinite(Number(manual.copiaId)));

  const importada = importarMusicaUsuarioNoDb('Nova Importada', 'Autor', ['Letra'], {
    aoDuplicar: 'perguntar',
  });
  assert.strictEqual(importada.ok, true);
  assert.ok(Number.isFinite(Number(importada.copiaId)));
  assert.notStrictEqual(Number(importada.copiaId), Number(importada.id));
});

test('a lista do banco continua mostrando só os originais', () => {
  const db = bancoLimpo();
  inserirMusicaUsuario('Uma', 'A', ['x']);
  inserirMusicaUsuario('Outra', 'B', ['y']);
  const originais = db.prepare('SELECT id FROM musicas WHERE parent_id IS NULL').all();
  assert.strictEqual(originais.length, 2);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM musicas').get().c, 4);
});

test('garantirCopiaPadraoNoDb cria a cópia de músicas antigas na primeira abertura', () => {
  const db = bancoLimpo();
  const id = semearSoOriginal(db, 'Antiga', 'Autor', ['Verso 1', 'Verso 2']);
  assert.strictEqual(obterCopiaPadraoDoRoot(id), null);

  const r = garantirCopiaPadraoNoDb(id);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.criada, true);
  assert.strictEqual(r.rootId, id);
  assert.notStrictEqual(r.id, id);

  const copia = db.prepare('SELECT * FROM musicas WHERE id = ?').get(r.id);
  assert.strictEqual(copia.is_immutable, 0);
  assert.strictEqual(Number(copia.parent_id), id);
  assert.deepStrictEqual(JSON.parse(copia.estrofes), ['Verso 1', 'Verso 2']);

  // O original não foi tocado.
  const original = db.prepare('SELECT * FROM musicas WHERE id = ?').get(id);
  assert.strictEqual(original.is_immutable, 1);
  assert.deepStrictEqual(JSON.parse(original.estrofes), ['Verso 1', 'Verso 2']);
});

test('garantirCopiaPadraoNoDb é idempotente e não duplica cópias', () => {
  const db = bancoLimpo();
  const ins = inserirMusicaUsuario('Uma', 'A', ['x']);

  const a = garantirCopiaPadraoNoDb(ins.id);
  const b = garantirCopiaPadraoNoDb(ins.id);
  assert.strictEqual(a.criada, false);
  assert.strictEqual(b.criada, false);
  assert.strictEqual(a.id, Number(ins.copiaId));
  assert.strictEqual(b.id, Number(ins.copiaId));
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM musicas').get().c, 2);
});

test('pedir a cópia padrão a partir de uma cópia devolve ela mesma', () => {
  bancoLimpo();
  const ins = inserirMusicaUsuario('Uma', 'A', ['x']);
  const nomeada = criarVersaoMusicaNoDb(ins.copiaId, 'AO VIVO');
  assert.strictEqual(nomeada.ok, true);

  const r = garantirCopiaPadraoNoDb(nomeada.id);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.criada, false);
  assert.strictEqual(r.id, Number(nomeada.id));
});

test('a cópia padrão continua sendo a mais antiga depois de novas versões', () => {
  bancoLimpo();
  const ins = inserirMusicaUsuario('Uma', 'A', ['x']);
  criarVersaoMusicaNoDb(ins.id, 'AO VIVO');
  criarVersaoMusicaNoDb(ins.id, 'ACÚSTICO');
  assert.strictEqual(Number(obterCopiaPadraoDoRoot(ins.id).id), Number(ins.copiaId));
});

test('editar a cópia não altera o original nem cria fork', () => {
  const db = bancoLimpo();
  const ins = inserirMusicaUsuario('Uma', 'A', ['original']);

  const r = atualizarMusicaNoDb(ins.copiaId, 'Uma editada', 'A', ['editado']);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.forked, false);
  assert.strictEqual(Number(r.id), Number(ins.copiaId));

  /* Título e artista são da MÚSICA, não da versão: mudam para a família toda
     (é o par de campos do cabeçalho, acima da barra de versões). O que a
     imutabilidade do original protege é a LETRA, e essa fica intacta. */
  const original = db.prepare('SELECT * FROM musicas WHERE id = ?').get(ins.id);
  assert.strictEqual(original.titulo, 'Uma editada');
  assert.deepStrictEqual(JSON.parse(original.estrofes), ['original']);
  assert.strictEqual(Number(original.is_immutable), 1);

  const copia = db.prepare('SELECT * FROM musicas WHERE id = ?').get(ins.copiaId);
  assert.strictEqual(copia.titulo, 'Uma editada');
  assert.deepStrictEqual(JSON.parse(copia.estrofes), ['editado']);

  // Nenhuma linha nova: a edição caiu na cópia que já existia.
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM musicas').get().c, 2);
});

test('apagar o original remove a família inteira, cópia incluída', () => {
  const db = bancoLimpo();
  const ins = inserirMusicaUsuario('Uma', 'A', ['x']);
  const { apagarMusicaUsuarioNoDb } = require('./db');
  const r = apagarMusicaUsuarioNoDb(ins.id);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.cascade, true);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM musicas').get().c, 0);
});

test('listarVersoesPorRootId traz original e cópia da música recém-criada', () => {
  bancoLimpo();
  const ins = inserirMusicaUsuario('Uma', 'A', ['x']);
  const versoes = listarVersoesPorRootId(ins.id);
  assert.strictEqual(versoes.length, 2);
  assert.strictEqual(versoes[0].is_immutable, 1);
  assert.strictEqual(versoes[1].is_immutable, 0);
  assert.strictEqual(versoes[1].rotulo, 'Cópia');
});

test('garantirCopiaPadraoNoDb rejeita id inexistente ou inválido', () => {
  bancoLimpo();
  assert.strictEqual(garantirCopiaPadraoNoDb('abc').erro, 'id inválido');
  assert.strictEqual(garantirCopiaPadraoNoDb(9999).erro, 'Não encontrado');
});

/* ---------------------------------------------------------------------------
 * Regra 1 — duas versões da mesma música não podem ter o mesmo nome.
 * ------------------------------------------------------------------------ */

test('criar versão com nome já usado é recusado, e nada é gravado', () => {
  const db = bancoLimpo();
  const r = inserirMusicaUsuario('Galileu', 'Fernandinho', ['Estrofe A']);
  assert.strictEqual(criarVersaoMusicaNoDb(r.copiaId, 'ENSAIO').ok, true);
  const antes = db.prepare('SELECT COUNT(*) AS c FROM musicas').get().c;

  const dup = criarVersaoMusicaNoDb(r.copiaId, 'ENSAIO');
  assert.strictEqual(dup.ok, false);
  assert.strictEqual(dup.codigo, ERRO_ROTULO_DUPLICADO);
  assert.match(dup.erro, /ENSAIO/);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM musicas').get().c, antes);

  /* Caixa não conta: «ensaio» é o mesmo nome. */
  assert.strictEqual(criarVersaoMusicaNoDb(r.copiaId, 'ensaio').ok, false);
  /* O nome do original também está tomado. */
  assert.strictEqual(criarVersaoMusicaNoDb(r.copiaId, 'Original').ok, false);
  /* Um nome livre continua a passar. */
  assert.strictEqual(criarVersaoMusicaNoDb(r.copiaId, 'ENSAIO/VOZ').ok, true);
});

test('renomear para um nome já usado é recusado; para o mesmo nome passa', () => {
  const db = bancoLimpo();
  const r = inserirMusicaUsuario('Galileu', 'Fernandinho', ['Estrofe A']);
  const v = criarVersaoMusicaNoDb(r.copiaId, 'ENSAIO');

  const dup = atualizarRotuloVersaoNoDb(v.id, 'Cópia');
  assert.strictEqual(dup.ok, false);
  assert.strictEqual(dup.codigo, ERRO_ROTULO_DUPLICADO);
  assert.strictEqual(
    db.prepare('SELECT rotulo FROM musicas WHERE id = ?').get(v.id).rotulo,
    'ENSAIO'
  );

  /* Renomear para o próprio nome não é conflito. */
  assert.strictEqual(atualizarRotuloVersaoNoDb(v.id, 'ENSAIO').ok, true);
  /* Nome livre grava. */
  assert.strictEqual(atualizarRotuloVersaoNoDb(v.id, 'ENSAIO/VOZ').ok, true);
  assert.strictEqual(
    db.prepare('SELECT rotulo FROM musicas WHERE id = ?').get(v.id).rotulo,
    'ENSAIO/VOZ'
  );
});

test('nome livre em músicas diferentes: a regra é por família', () => {
  bancoLimpo();
  const a = inserirMusicaUsuario('Galileu', 'Fernandinho', ['A']);
  const b = inserirMusicaUsuario('Ousado Amor', 'Isaias Saad', ['B']);
  assert.strictEqual(criarVersaoMusicaNoDb(a.copiaId, 'ENSAIO').ok, true);
  assert.strictEqual(criarVersaoMusicaNoDb(b.copiaId, 'ENSAIO').ok, true);
  assert.strictEqual(existeRotuloVersaoNaFamilia(a.id, 'ENSAIO'), true);
  assert.strictEqual(existeRotuloVersaoNaFamilia(b.id, 'OUTRO'), false);
});

/* ---------------------------------------------------------------------------
 * Regra 2 — a Cópia padrão editada passa a «Editada».
 * ------------------------------------------------------------------------ */

test('editar a letra da Cópia padrão renomeia-a para «Editada»', () => {
  const db = bancoLimpo();
  const r = inserirMusicaUsuario('Galileu', 'Fernandinho', ['Estrofe A']);
  assert.strictEqual(
    db.prepare('SELECT rotulo FROM musicas WHERE id = ?').get(r.copiaId).rotulo,
    'Cópia'
  );

  const up = atualizarMusicaNoDb(r.copiaId, 'Galileu', 'Fernandinho', ['Estrofe A editada']);
  assert.strictEqual(up.ok, true);
  assert.strictEqual(up.forked, false);
  assert.strictEqual(up.rotulo, 'Editada');
  assert.strictEqual(
    db.prepare('SELECT rotulo FROM musicas WHERE id = ?').get(r.copiaId).rotulo,
    'Editada'
  );
  /* O original continua intacto. */
  const original = db.prepare('SELECT * FROM musicas WHERE id = ?').get(r.id);
  assert.strictEqual(original.is_immutable, 1);
  assert.deepStrictEqual(JSON.parse(original.estrofes), ['Estrofe A']);
  /* E nenhuma versão nova foi criada. */
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM musicas').get().c, 2);
});

test('sem alterar a letra, a Cópia padrão mantém o nome', () => {
  const db = bancoLimpo();
  const r = inserirMusicaUsuario('Galileu', 'Fernandinho', ['Estrofe A']);

  /* Gravar o mesmo texto não é edição. */
  atualizarMusicaNoDb(r.copiaId, 'Galileu', 'Fernandinho', ['Estrofe A']);
  assert.strictEqual(
    db.prepare('SELECT rotulo FROM musicas WHERE id = ?').get(r.copiaId).rotulo,
    'Cópia'
  );

  /* Mexer só em título/artista também não. */
  atualizarMusicaNoDb(r.copiaId, 'Galileu (ao vivo)', 'Fernandinho', ['Estrofe A']);
  assert.strictEqual(
    db.prepare('SELECT rotulo FROM musicas WHERE id = ?').get(r.copiaId).rotulo,
    'Cópia'
  );
});

test('a regra é só da Cópia padrão: versão com nome próprio mantém o nome', () => {
  const db = bancoLimpo();
  const r = inserirMusicaUsuario('Galileu', 'Fernandinho', ['Estrofe A']);
  const v = criarVersaoMusicaNoDb(r.copiaId, 'ENSAIO');

  const up = atualizarMusicaNoDb(v.id, 'Galileu', 'Fernandinho', ['Outra letra']);
  assert.strictEqual(up.ok, true);
  assert.strictEqual(up.rotulo, 'ENSAIO');
  assert.strictEqual(
    db.prepare('SELECT rotulo FROM musicas WHERE id = ?').get(v.id).rotulo,
    'ENSAIO'
  );
});

/* ---------------------------------------------------------------------------
 * Regra 3 — a Cópia padrão recupera o nome ao voltar a ser igual ao Original.
 * ------------------------------------------------------------------------ */

test('revertida a edição, a Cópia padrão volta a chamar-se «Cópia»', () => {
  const db = bancoLimpo();
  const r = inserirMusicaUsuario('Galileu', 'Fernandinho', ['Estrofe A']);
  const rotuloDe = (id) => db.prepare('SELECT rotulo FROM musicas WHERE id = ?').get(id).rotulo;

  atualizarMusicaNoDb(r.copiaId, 'Galileu', 'Fernandinho', ['Estrofe A editada']);
  assert.strictEqual(rotuloDe(r.copiaId), 'Editada');

  /* Revertida ao texto do Original, recupera o nome no próprio salvamento. */
  const volta = atualizarMusicaNoDb(r.copiaId, 'Galileu', 'Fernandinho', ['Estrofe A']);
  assert.strictEqual(volta.ok, true);
  assert.strictEqual(volta.rotulo, 'Cópia');
  assert.strictEqual(rotuloDe(r.copiaId), 'Cópia');
  /* Sem versão nova e com o Original intacto. */
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM musicas').get().c, 2);
  assert.strictEqual(Number(db.prepare('SELECT is_immutable FROM musicas WHERE id = ?').get(r.id).is_immutable), 1);

  /* E o ciclo repete-se. */
  atualizarMusicaNoDb(r.copiaId, 'Galileu', 'Fernandinho', ['Outra letra']);
  assert.strictEqual(rotuloDe(r.copiaId), 'Editada');
  atualizarMusicaNoDb(r.copiaId, 'Galileu', 'Fernandinho', ['Estrofe A']);
  assert.strictEqual(rotuloDe(r.copiaId), 'Cópia');
});

test('qualquer diferença mantém «Editada» — a igualdade é rigorosa', () => {
  const db = bancoLimpo();
  const r = inserirMusicaUsuario('Galileu', 'Fernandinho', ['Estrofe A']);
  const rotuloDe = (id) => db.prepare('SELECT rotulo FROM musicas WHERE id = ?').get(id).rotulo;

  atualizarMusicaNoDb(r.copiaId, 'Galileu', 'Fernandinho', ['Estrofe A editada']);
  /* Um espaço a mais não é o mesmo conteúdo. */
  atualizarMusicaNoDb(r.copiaId, 'Galileu', 'Fernandinho', ['Estrofe A ']);
  assert.strictEqual(rotuloDe(r.copiaId), 'Editada');
  /* Uma estrofe vazia a mais também não. */
  atualizarMusicaNoDb(r.copiaId, 'Galileu', 'Fernandinho', ['Estrofe A', '']);
  assert.strictEqual(rotuloDe(r.copiaId), 'Editada');
});

test('cópia criada pelo utilizador mantém o nome mesmo idêntica ao Original', () => {
  const db = bancoLimpo();
  const r = inserirMusicaUsuario('Galileu', 'Fernandinho', ['Estrofe A']);
  const minha = criarVersaoMusicaNoDb(r.copiaId, 'Minha versão');
  assert.strictEqual(minha.ok, true);

  /* Conteúdo igualzinho ao do Original e salva: o nome é dele, fica. */
  const up = atualizarMusicaNoDb(minha.id, 'Galileu', 'Fernandinho', ['Estrofe A']);
  assert.strictEqual(up.ok, true);
  assert.strictEqual(up.rotulo, 'Minha versão');
  assert.strictEqual(
    db.prepare('SELECT rotulo FROM musicas WHERE id = ?').get(minha.id).rotulo,
    'Minha versão'
  );
});

test('nome «Cópia» ocupado por outra versão: a Cópia padrão não o recupera', () => {
  const db = bancoLimpo();
  const r = inserirMusicaUsuario('Galileu', 'Fernandinho', ['Estrofe A']);
  const rotuloDe = (id) => db.prepare('SELECT rotulo FROM musicas WHERE id = ?').get(id).rotulo;

  atualizarMusicaNoDb(r.copiaId, 'Galileu', 'Fernandinho', ['Estrofe A editada']);
  /* Com o nome livre, o utilizador cria outra versão chamada «Cópia». */
  assert.strictEqual(criarVersaoMusicaNoDb(r.copiaId, 'Cópia').ok, true);

  atualizarMusicaNoDb(r.copiaId, 'Galileu', 'Fernandinho', ['Estrofe A']);
  /* Renomear aqui daria duas «Cópia» no cabeçalho — fica como está. */
  assert.strictEqual(rotuloDe(r.copiaId), 'Editada');
});

test('criar versão com a letra editada: nasce com o conteúdo e o nome, sem tocar no pai', () => {
  const db = bancoLimpo();
  const ins = inserirMusicaUsuario('Uma', 'A', ['original']);
  const v = criarVersaoMusicaNoDb(ins.copiaId, 'Ao vivo', { titulo: 'Uma', artista: 'A', estrofes: ['nova letra'] });
  assert.strictEqual(v.ok, true);
  const nova = db.prepare('SELECT * FROM musicas WHERE id = ?').get(v.id);
  assert.deepStrictEqual(JSON.parse(nova.estrofes), ['nova letra']);
  assert.strictEqual(nova.rotulo, 'Ao vivo');
  assert.strictEqual(Number(nova.parent_id), Number(ins.copiaId));
  const copia = db.prepare('SELECT * FROM musicas WHERE id = ?').get(ins.copiaId);
  assert.deepStrictEqual(JSON.parse(copia.estrofes), ['original']);
  assert.strictEqual(copia.rotulo, 'Cópia');
  const original = db.prepare('SELECT * FROM musicas WHERE id = ?').get(ins.id);
  assert.deepStrictEqual(JSON.parse(original.estrofes), ['original']);
});

test('criar versão com letra editada recusa nome repetido sem gravar nada', () => {
  const db = bancoLimpo();
  const ins = inserirMusicaUsuario('Uma', 'A', ['original']);
  assert.strictEqual(criarVersaoMusicaNoDb(ins.id, 'Ao vivo', { estrofes: ['a'] }).ok, true);
  const antes = db.prepare('SELECT COUNT(*) AS c FROM musicas').get().c;
  const dup = criarVersaoMusicaNoDb(ins.id, 'ao vivo', { estrofes: ['b'] });
  assert.strictEqual(dup.ok, false);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS c FROM musicas').get().c, antes);
});
