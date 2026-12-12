/**
 * Ações do menu de contexto da faixa de slides (modo Slides): duplicar, excluir em lote e o
 * estado da seleção múltipla. Lógica pura, sem DOM — `painel/slidesStrip.js` faz a fiação.
 *
 * Índices são 0-based sobre `musicaAtiva.estrofes`. O slide preto final é o índice
 * `estrofes.length` e nunca é duplicado, excluído nem selecionado.
 */

/**
 * Insere uma cópia da estrofe `indice` logo à direita dela. Não altera o array recebido.
 *
 * O slide ativo acompanha o seu conteúdo: se estava depois do original (incluindo o preto
 * final), anda uma posição.
 *
 * @param {string[]} estrofes
 * @param {number} indice
 * @param {number} estrofeAtiva
 * @returns {{ estrofes: string[], estrofeAtiva: number, indiceCopia: number } | null}
 */
export function duplicarEstrofeNoIndice(estrofes, indice, estrofeAtiva) {
  if (!Array.isArray(estrofes)) return null;
  if (!Number.isInteger(indice) || indice < 0 || indice >= estrofes.length) return null;
  const novas = estrofes.slice();
  novas.splice(indice + 1, 0, estrofes[indice]);
  let ativa = estrofeAtiva;
  if (Number.isFinite(ativa) && ativa > indice) ativa += 1;
  return { estrofes: novas, estrofeAtiva: ativa, indiceCopia: indice + 1 };
}

/**
 * Normaliza uma lista de índices a excluir: inteiros válidos, sem repetição, por ordem.
 *
 * @param {Iterable<number>} indices
 * @param {number} total
 * @returns {number[]}
 */
export function normalizarIndicesExclusao(indices, total) {
  const set = new Set();
  for (const v of indices || []) {
    const n = Number(v);
    if (Number.isInteger(n) && n >= 0 && n < total) set.add(n);
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * Remove as estrofes nos `indices`. Não altera o array recebido.
 *
 * Devolve `null` quando nada há a remover ou quando a remoção deixaria a música sem
 * estrofes (é necessária pelo menos uma).
 *
 * Slide ativo: se sobreviveu, acompanha o seu conteúdo; se foi removido, passa ao slide
 * restante imediatamente anterior (ou ao primeiro). O preto final continua preto.
 *
 * @param {string[]} estrofes
 * @param {Iterable<number>} indices
 * @param {number} estrofeAtiva
 * @returns {{ estrofes: string[], estrofeAtiva: number, removidos: number[] } | null}
 */
export function excluirEstrofesNosIndices(estrofes, indices, estrofeAtiva) {
  if (!Array.isArray(estrofes)) return null;
  const total = estrofes.length;
  const removidos = normalizarIndicesExclusao(indices, total);
  if (!removidos.length) return null;
  if (total - removidos.length < 1) return null;
  const set = new Set(removidos);
  const novas = estrofes.filter((_, i) => !set.has(i));

  let ativa = estrofeAtiva;
  if (Number.isFinite(ativa)) {
    if (ativa >= total) {
      ativa = novas.length;
    } else if (ativa >= 0) {
      const antes = removidos.filter((i) => i < ativa).length;
      ativa = set.has(ativa) ? Math.max(0, ativa - antes - 1) : ativa - antes;
      if (ativa >= novas.length) ativa = novas.length - 1;
    }
  }
  return { estrofes: novas, estrofeAtiva: ativa, removidos };
}

/**
 * Estado da seleção múltipla da faixa. Preso a uma música (`chave`): se a faixa passar a
 * mostrar outra música, ou o número de slides mudar por fora, a seleção cai.
 */
export function criarSelecaoSlides() {
  let ativo = false;
  let chave = null;
  let total = 0;
  const indices = new Set();
  /** Âncora do Shift+clique: último slide marcado/desmarcado individualmente. */
  let ancora = null;

  return {
    estaAtiva: () => ativo,
    indices: () => [...indices].sort((a, b) => a - b),
    tamanho: () => indices.size,
    contem: (i) => indices.has(i),
    ancora: () => ancora,

    /** Entra no modo de seleção com `indiceInicial` já marcado. */
    ativar(chaveMusica, totalSlides, indiceInicial) {
      ativo = true;
      chave = chaveMusica;
      total = totalSlides;
      indices.clear();
      ancora = null;
      if (Number.isInteger(indiceInicial) && indiceInicial >= 0 && indiceInicial < total) {
        indices.add(indiceInicial);
        ancora = indiceInicial;
      }
    },

    /** Marca/desmarca. Devolve se o índice ficou selecionado. */
    alternar(i) {
      if (!ativo || !Number.isInteger(i) || i < 0 || i >= total) return false;
      ancora = i;
      if (indices.has(i)) {
        indices.delete(i);
        return false;
      }
      indices.add(i);
      return true;
    },

    /**
     * Shift+clique: acrescenta à seleção todos os slides entre a âncora e `i` (inclusive).
     * Sem âncora, marca só `i`. A âncora não muda, para o operador poder corrigir o fim do
     * intervalo com outro Shift+clique.
     */
    selecionarIntervalo(i) {
      if (!ativo || !Number.isInteger(i) || i < 0 || i >= total) return;
      const de = Number.isInteger(ancora) && ancora < total ? ancora : i;
      if (!Number.isInteger(ancora) || ancora >= total) ancora = i;
      const [a, b] = de <= i ? [de, i] : [i, de];
      for (let k = a; k <= b; k++) indices.add(k);
    },

    /** Ctrl+A: todos os slides da música (o preto final nunca entra). */
    selecionarTodos() {
      if (!ativo) return;
      for (let k = 0; k < total; k++) indices.add(k);
    },

    sair() {
      ativo = false;
      ancora = null;
      chave = null;
      total = 0;
      indices.clear();
    },

    /**
     * Confirma que a seleção ainda se refere ao que a faixa mostra. Devolve `false` (e sai
     * do modo) quando a música ou o número de slides mudou.
     */
    sincronizar(chaveMusica, totalSlides) {
      if (!ativo) return false;
      if (chaveMusica !== chave || totalSlides !== total) {
        this.sair();
        return false;
      }
      return true;
    },

    /**
     * A mesma música voltou do servidor como outro objeto (gravar recarrega; pode até
     * mudar de id, se o servidor criar a cópia «Editada»). Só troca a chave — o total
     * continua a ser conferido por `sincronizar`.
     */
    rechavear(chaveMusica) {
      if (ativo) chave = chaveMusica;
    },

    /** Após uma alteração feita pela própria faixa (duplicar/excluir), recomeça a contagem. */
    redefinirTotal(totalSlides, novosIndices = []) {
      if (!ativo) return;
      total = totalSlides;
      indices.clear();
      if (Number.isInteger(ancora) && ancora >= total) ancora = null;
      for (const i of novosIndices) if (Number.isInteger(i) && i >= 0 && i < total) indices.add(i);
    },
  };
}

/**
 * Índices que sobrevivem a uma exclusão, já deslocados para as novas posições.
 *
 * @param {number[]} indices
 * @param {number[]} removidos
 * @returns {number[]}
 */
export function remapearIndicesAposExclusao(indices, removidos) {
  const rem = new Set(removidos);
  return indices
    .filter((i) => !rem.has(i))
    .map((i) => i - removidos.filter((r) => r < i).length);
}

/**
 * Índices depois de inserir uma cópia em `indiceCopia` (os que estavam nessa posição ou à
 * direita andam uma casa).
 *
 * @param {number[]} indices
 * @param {number} indiceCopia
 * @returns {number[]}
 */
export function remapearIndicesAposDuplicar(indices, indiceCopia) {
  return indices.map((i) => (i >= indiceCopia ? i + 1 : i));
}

/**
 * Move as estrofes `indices` (uma ou várias) para o intervalo `destino`, preservando a ordem
 * relativa entre elas. Não altera o array recebido e não toca no conteúdo das estrofes.
 *
 * `destino` é a fresta 0…n na ordem ORIGINAL: 0 = antes do primeiro slide, n = depois do
 * último (antes do preto final). Soltar o grupo dentro dele mesmo é um não-movimento.
 *
 * O slide ativo acompanha o seu conteúdo; o preto final continua preto.
 *
 * @param {string[]} estrofes
 * @param {Iterable<number>} indices
 * @param {number} destino
 * @param {number} estrofeAtiva
 * @returns {{ estrofes: string[], estrofeAtiva: number, novosIndices: number[], mapa: number[] } | null}
 *   `mapa[i]` = nova posição do slide que estava em `i`. `null` se nada mudar.
 */
export function moverEstrofes(estrofes, indices, destino, estrofeAtiva) {
  if (!Array.isArray(estrofes)) return null;
  const n = estrofes.length;
  const mover = normalizarIndicesExclusao(indices, n);
  if (!mover.length || !Number.isInteger(destino) || destino < 0 || destino > n) return null;
  const setMover = new Set(mover);
  const resto = [];
  for (let i = 0; i < n; i++) if (!setMover.has(i)) resto.push(i);
  /* Fresta no array sem os movidos: quantos slides restantes ficam antes dela. */
  const pos = resto.filter((i) => i < destino).length;
  const ordem = [...resto.slice(0, pos), ...mover, ...resto.slice(pos)];
  if (ordem.every((orig, novo) => orig === novo)) return null;
  const mapa = new Array(n);
  ordem.forEach((orig, novo) => {
    mapa[orig] = novo;
  });
  let ativa = estrofeAtiva;
  if (Number.isInteger(ativa) && ativa >= 0 && ativa < n) ativa = mapa[ativa];
  return {
    estrofes: ordem.map((orig) => estrofes[orig]),
    estrofeAtiva: ativa,
    novosIndices: mover.map((i) => mapa[i]),
    mapa,
  };
}
