/**
 * Faixa de slides: renderização da grelha, menu de contexto, edição rápida do slide e exclusão. Movido
 * verbatim do núcleo (`controllerAppCore.js`); o que o núcleo ainda possui entra por
 * `registrarDependenciasSlidesStrip`.
 */
import { SVG_MENU_EDITAR, SVG_MENU_EXCLUIR } from './playlistMenus.js';
import { SVG_MENU_DUPLICAR, SVG_MENU_SELECIONAR_VARIAS } from './bibliotecaMusicas.js';
import {
  criarSelecaoSlides,
  duplicarEstrofeNoIndice,
  excluirEstrofesNosIndices,
  moverEstrofes,
  normalizarIndicesExclusao,
  remapearIndicesAposDuplicar,
  remapearIndicesAposExclusao,
} from '../modules/acoesSlidesFaixa.js';
import { atualizarEstadoBtnProximaMusicaPlaylist } from './playlistTransmitidas.js';
import { atualizarNotaSlideControladorUI } from '../modules/notasSlideControlador.js';
import { criarMenuFlutuante } from '../modules/menuFlutuante.js';
import { digestEstrofesParaStripFaixa, textoSlideSnippetHtmlParaChip } from '../modules/slidesGrelha.js';
import { persistirMusicaAtivaNoServidor, renderEstrofesEditor } from './editorEstrofes.js';
import { estadoPainel, projecao } from './estadoPainel.js';
import { ajustarEncaixeGrelhaSlidesModoSlides, atualizarSomenteAtivoFaixaSlides, podeAtualizarSomenteAtivoFaixaSlides, slidesGrelha } from './slidesGrelhaPainel.js';
import { atualizarPreviewOperador, atualizarSlidesInstrucoes, definirControlosZoomFaixaSlidesInertes, definirNomeMusicaBarraSlides, definirVazioDaFaixaSlidesVisivel } from './previewProjecao.js';
import { ehModoApresentacaoOperador, ehModoBibliaOperador, ehModoSlidesOperador } from './modosUi.js';
import { emitirEstrofeAoServidor, exibirEstrofe, montarPayloadExibirMusica, projetarPorDuploCliqueCentral } from './projecaoMusica.js';
import { marcacaoEstrofeEditor } from './toolbarEdicaoHome.js';
import { aplicarSeparacaoEstrofesPorLinhasVaziasNoIndice } from './splitEstrofes.js';

/** Seleção múltipla de slides da faixa (menu de contexto → «Selecionar»). */
const selecaoSlides = criarSelecaoSlides();

/**
 * Modo Reorganizar (menu de contexto → «Reorganizar»). Desligado por padrão: só com ele
 * ligado os chips ficam `draggable` e a grelha aceita soltar. Preso à música em que foi
 * ligado (`musicaReorganizada`), como a seleção.
 */
let reorganizando = false;
let musicaReorganizada = null;

/** Ícone «mover» do item Reorganizar. Markup estático do código. */
const SVG_MENU_REORGANIZAR =
  '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18"/><path d="m9 6 3-3 3 3"/><path d="m9 18 3 3 3-3"/><path d="M3 12h18"/><path d="m6 9-3 3 3 3"/><path d="m18 9 3 3-3 3"/></svg>';

/**
 * Verdadeiro enquanto uma ação da faixa grava a música: a gravação recarrega-a do servidor
 * (objeto novo, às vezes id novo) e a seleção deve sobreviver a isso.
 */
let gravandoPelaFaixa = false;

/** Grava a música ativa sem perder a seleção múltipla com a recarga que se segue. */
async function persistirMantendoSelecao() {
  gravandoPelaFaixa = true;
  try {
    return await persistirMusicaAtivaNoServidor();
  } finally {
    gravandoPelaFaixa = false;
    aplicarSelecaoNaFaixa();
  }
}

export function renderSlidesStrip() {
  const dock = document.getElementById('slides-dock');
  const grid = document.getElementById('slides-grid');
  const nomeEl = document.getElementById('slides-musica-nome');
  if (grid) grid.dataset.slidesCols = String(slidesGrelha.getSlidesPorLinha());
  /* Só os dois ramos que deixam chips de estrofe na grelha mantêm a seleção múltipla viva. */
  let chipsDeEstrofeNaGrelha = false;

  try {
  if (ehModoApresentacaoOperador()) {
    dock.classList.add('oculto');
    document.body.classList.remove('slides-rail-aberto');
    return;
  }

  const semMusicaCarregada = !estadoPainel.musicaAtiva || !estadoPainel.musicaAtiva.estrofes;

  /*
   * Esconder a faixa inteira só se vale para fora do modo slides.
   *
   * Antes, `!musicaAtiva` bastava para esconder — e como este ramo corre primeiro, ao
   * abrir o modo slides o painel aparecia sem barra nenhuma: duas prévias pretas a
   * flutuar no meio do ecrã, sem nada a dizer que falta escolher uma música. O ramo
   * seguinte, que mostra a barra vazia, nunca era alcançado.
   */
  if ((ehModoBibliaOperador() || semMusicaCarregada) && !ehModoSlidesOperador()) {
    dock.classList.add('oculto');
    grid.innerHTML = '';
    grid.style.zoom = '';
    delete grid.dataset.stripMusicaId;
    delete grid.dataset.stripEstrofeCount;
    delete grid.dataset.stripDigest;
    delete grid.dataset.stripProjecao;
    atualizarSlidesInstrucoes();
    document.body.classList.remove('slides-rail-aberto');
    return;
  }

  /**
   * Modo slides ocioso: barra à vista, grelha vazia.
   *
   * Dois caminhos chegam aqui — abrir o modo sem música nenhuma carregada, e música
   * vinda só do banco (modo completo), que não preenche a faixa ao alternar de modo.
   * Assim que a playlist arma uma música, o comportamento volta a ser o de sempre.
   */
  if (ehModoSlidesOperador() && (semMusicaCarregada || !estadoPainel.faixaSlidesHabilitadaPorPlaylistNoModoSlides)) {
    dock.classList.toggle('oculto', false);
    if (nomeEl) definirNomeMusicaBarraSlides(nomeEl, '');
    grid.innerHTML = '';
    grid.style.zoom = '';
    delete grid.dataset.stripMusicaId;
    delete grid.dataset.stripEstrofeCount;
    delete grid.dataset.stripDigest;
    delete grid.dataset.stripProjecao;
    document.body.classList.remove('slides-rail-aberto');
    const btnNx = document.getElementById('btn-proxima-musica-playlist');
    if (btnNx) btnNx.disabled = true;
    definirControlosZoomFaixaSlidesInertes(true);
    definirVazioDaFaixaSlidesVisivel(true);
    atualizarSlidesInstrucoes();
    queueMicrotask(() => ajustarEncaixeGrelhaSlidesModoSlides());
    return;
  }

  /* Home + letra completa: a faixa não é o destino. Não montar chips. */
  if (estadoPainel.modoLetraCompletaCentral && !ehModoSlidesOperador()) {
    dock.classList.add('oculto');
    document.body.classList.remove('slides-rail-aberto');
    atualizarSlidesInstrucoes();
    return;
  }

  definirControlosZoomFaixaSlidesInertes(false);
  definirVazioDaFaixaSlidesVisivel(false);

  if (podeAtualizarSomenteAtivoFaixaSlides()) {
    chipsDeEstrofeNaGrelha = true;
    if (nomeEl) definirNomeMusicaBarraSlides(nomeEl, estadoPainel.musicaAtiva.titulo || '');
    atualizarSomenteAtivoFaixaSlides();
    dock.classList.toggle('oculto', !ehModoSlidesOperador());
    document.body.classList.toggle(
      'slides-rail-aberto',
      ehModoSlidesOperador() && !!estadoPainel.musicaAtiva && !estadoPainel.slidesRailUserRecolhido
    );
    atualizarEstadoBtnProximaMusicaPlaylist();
    atualizarSlidesInstrucoes();
    return;
  }

  if (nomeEl) definirNomeMusicaBarraSlides(nomeEl, estadoPainel.musicaAtiva.titulo || '');

  /* 1º frame com a fonte CSS; o auto-fit dos snippets corre depois, em lotes. */
  if (grid.style.visibility === 'hidden') grid.style.visibility = '';
  grid.innerHTML = '';
  const nEst = estadoPainel.musicaAtiva.estrofes.length;
  const idxSlidePreto = nEst;
  chipsDeEstrofeNaGrelha = true;

  estadoPainel.musicaAtiva.estrofes.forEach((estrofe, i) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'slide-chip' + (estadoPainel.estrofeAtiva === i ? ' ativo' : '');
    chip.dataset.i = String(i);
    chip.setAttribute('aria-current', estadoPainel.estrofeAtiva === i ? 'true' : 'false');
    chip.innerHTML = `
      <span class="slide-num">${i + 1}</span>
      <span class="slide-snippet">${textoSlideSnippetHtmlParaChip(estrofe)}</span>
    `;
    chip.onclick = (ev) => {
      ev.preventDefault();
      /* Seleção (ou Ctrl/Shift+clique, que a inicia): só marca/desmarca — nada vai às telas. */
      /* Em Reorganizar, o clique marca slides para mover em grupo — também nada vai às telas. */
      if (selecaoSlides.estaAtiva() || reorganizando || ev.ctrlKey || ev.metaKey || ev.shiftKey) {
        tratarCliqueDeSelecao(i, ev);
        return;
      }
      /* Sem projeção: 1 clique só seleciona. Com projeção ativa: 1 clique troca o slide no ar.
         Nos dois casos a grelha rola como rolaria com as setas. */
      if (estadoPainel.projecaoMusicaEmitidaNoServidor) {
        projetarPorDuploCliqueCentral(i, { rolarComoNasSetas: true });
        return;
      }
      exibirEstrofe(i);
    };
    /* Duplo clique só para iniciar a projeção — com ela já no ar, o clique único basta. */
    if (!estadoPainel.projecaoMusicaEmitidaNoServidor) {
      chip.addEventListener('dblclick', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (selecaoSlides.estaAtiva()) return;
        projetarPorDuploCliqueCentral(i);
      });
    }
    /* Shift+clique num botão marcaria o texto entre os chips; o intervalo é nosso. */
    chip.addEventListener('mousedown', (ev) => {
      if (ev.shiftKey) ev.preventDefault();
    });
    chip.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      abrirMenuContextoSlideStrip(ev.clientX, ev.clientY, i);
    });
    grid.appendChild(chip);
  });

  const chipPreto = document.createElement('button');
  chipPreto.type = 'button';
  chipPreto.className = 'slide-chip slide-chip--preto' + (estadoPainel.estrofeAtiva === idxSlidePreto ? ' ativo' : '');
  chipPreto.dataset.i = String(idxSlidePreto);
  chipPreto.innerHTML = '';
  chipPreto.setAttribute('aria-label', 'Slide preto');
  chipPreto.setAttribute('aria-current', estadoPainel.estrofeAtiva === idxSlidePreto ? 'true' : 'false');
  chipPreto.onclick = (ev) => {
    ev.preventDefault();
    if (selecaoSlides.estaAtiva()) return;
    if (estadoPainel.projecaoMusicaEmitidaNoServidor) {
      projetarPorDuploCliqueCentral(idxSlidePreto, { rolarComoNasSetas: true });
      return;
    }
    exibirEstrofe(idxSlidePreto);
  };
  if (!estadoPainel.projecaoMusicaEmitidaNoServidor) {
    chipPreto.addEventListener('dblclick', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (selecaoSlides.estaAtiva()) return;
      projetarPorDuploCliqueCentral(idxSlidePreto);
    });
  }
  grid.appendChild(chipPreto);

  /** Faixa inferior de slides existe apenas no modo slides. */
  dock.classList.toggle('oculto', !ehModoSlidesOperador());
  document.body.classList.toggle(
    'slides-rail-aberto',
    ehModoSlidesOperador() && !!estadoPainel.musicaAtiva && !estadoPainel.slidesRailUserRecolhido
  );

  const btnNx = document.getElementById('btn-proxima-musica-playlist');
  if (btnNx) {
    atualizarEstadoBtnProximaMusicaPlaylist();
  }

  atualizarSlidesInstrucoes();
  grid.dataset.stripMusicaId = String(estadoPainel.musicaAtiva.id ?? '');
  grid.dataset.stripEstrofeCount = String(nEst);
  grid.dataset.stripDigest = digestEstrofesParaStripFaixa(estadoPainel.musicaAtiva.estrofes);
  grid.dataset.stripProjecao = estadoPainel.projecaoMusicaEmitidaNoServidor ? '1' : '0';
  queueMicrotask(() => ajustarEncaixeGrelhaSlidesModoSlides());
  } finally {
    try {
      if (!chipsDeEstrofeNaGrelha) {
        selecaoSlides.sair();
        reorganizando = false;
        musicaReorganizada = null;
      }
      aplicarSelecaoNaFaixa();
    } catch (_) {
      // intencional — erro ignorado
    }
    try {
      atualizarNotaSlideControladorUI();
    } catch (_) {
  // intencional — erro ignorado
}
  }
}

let slideQuickEditIndex = null;

const menuContextoSlideStrip = criarMenuFlutuante({
  id: 'slides-strip-context-menu',
  rotuloAria: 'Ações do slide',
});

function fecharMenuContextoSlideStrip() {
  menuContextoSlideStrip.fechar();
}

function abrirMenuContextoSlideStrip(clientX, clientY, slideIndex) {
  const est = estadoPainel.musicaAtiva?.estrofes;
  if (!(slideIndex >= 0) || !Array.isArray(est) || slideIndex >= est.length) return;
  const emSelecao = selecaoSlides.estaAtiva();
  /* Clicar num slide marcado age sobre a seleção inteira; num slide fora dela, só sobre ele. */
  const alvos = emSelecao && selecaoSlides.contem(slideIndex) ? selecaoSlides.indices() : [slideIndex];
  const excluiTudo = alvos.length >= est.length;
  menuContextoSlideStrip.abrirNoPonto(clientX, clientY, {
    itens: [
      {
        rotulo: 'Editar',
        svg: SVG_MENU_EDITAR,
        aoEscolher: () => abrirSlideQuickEditModal(slideIndex),
      },
      {
        rotulo: 'Duplicar',
        svg: SVG_MENU_DUPLICAR,
        aoEscolher: () => duplicarSlideDaFaixa(slideIndex),
      },
      emSelecao
        ? {
            rotulo: 'Concluir seleção',
            svg: SVG_MENU_SELECIONAR_VARIAS,
            aoEscolher: () => sairSelecaoSlides(),
          }
        : {
            rotulo: 'Selecionar',
            svg: SVG_MENU_SELECIONAR_VARIAS,
            aoEscolher: () => entrarSelecaoSlides(slideIndex),
          },
      reorganizando
        ? {
            rotulo: 'Concluir reorganização',
            svg: SVG_MENU_REORGANIZAR,
            aoEscolher: () => sairReorganizacaoSlides(),
          }
        : {
            rotulo: 'Reorganizar',
            svg: SVG_MENU_REORGANIZAR,
            aoEscolher: () => entrarReorganizacaoSlides(),
          },
      {
        rotulo: alvos.length > 1 ? `Excluir ${alvos.length} slides selecionados` : 'Excluir',
        svg: SVG_MENU_EXCLUIR,
        variante: 'perigo',
        separadorAntes: true,
        desabilitado: excluiTudo,
        dica: excluiTudo ? 'É necessário pelo menos um slide.' : undefined,
        aoEscolher: () => pedirExclusaoSlides(alvos),
      },
    ],
  });
}

/* ── Seleção múltipla ─────────────────────────────────────────────── */


/** Seleção ativa? (para atalhos de teclado e testes manuais). */
export function selecaoSlidesFaixaAtiva() {
  return selecaoSlides.estaAtiva();
}

function entrarSelecaoSlides(indiceInicial) {
  const m = estadoPainel.musicaAtiva;
  if (!m || !Array.isArray(m.estrofes)) return;
  selecaoSlides.ativar(m, m.estrofes.length, indiceInicial);
  aplicarSelecaoNaFaixa();
}

/**
 * Clique esquerdo com seleção ativa, ou com Ctrl/⌘/Shift fora dela.
 *
 * - Ctrl+clique fora da seleção: entra no modo com esse slide marcado.
 * - Shift+clique fora da seleção: entra no modo com o intervalo do slide ativo até este.
 * - Dentro do modo: clique (com ou sem Ctrl) alterna; Shift+clique acrescenta o intervalo
 *   desde o último slide alternado.
 */
function tratarCliqueDeSelecao(i, ev) {
  const m = estadoPainel.musicaAtiva;
  if (!m || !Array.isArray(m.estrofes)) return;
  if (!selecaoSlides.estaAtiva()) {
    const n = m.estrofes.length;
    const ativa = estadoPainel.estrofeAtiva;
    const inicio = ev.shiftKey && Number.isInteger(ativa) && ativa >= 0 && ativa < n ? ativa : i;
    selecaoSlides.ativar(m, n, inicio);
    if (ev.shiftKey) selecaoSlides.selecionarIntervalo(i);
  } else if (ev.shiftKey) {
    selecaoSlides.selecionarIntervalo(i);
  } else {
    selecaoSlides.alternar(i);
  }
  aplicarSelecaoNaFaixa();
}

/** Ctrl+A: entra na seleção (se preciso) e marca todos os slides da música. */
function selecionarTodosSlides() {
  const m = estadoPainel.musicaAtiva;
  if (!m || !Array.isArray(m.estrofes) || !m.estrofes.length) return;
  if (!selecaoSlides.estaAtiva()) selecaoSlides.ativar(m, m.estrofes.length);
  selecaoSlides.selecionarTodos();
  aplicarSelecaoNaFaixa();
}

/** A faixa mostra chips de estrofe (modo Slides, música carregada, faixa visível)? */
function faixaComSlidesVisivel() {
  if (!ehModoSlidesOperador()) return false;
  const dock = document.getElementById('slides-dock');
  if (!dock || dock.classList.contains('oculto')) return false;
  return !!document.querySelector('#slides-grid .slide-chip:not(.slide-chip--preto)');
}

/* ── Reorganizar ──────────────────────────────────────────────────── */

/** Modo Reorganizar ligado? */
export function reorganizacaoSlidesAtiva() {
  return reorganizando;
}

/** Liga o arrastar e soltar. Uma seleção já feita é mantida: arrastá-la move o grupo. */
function entrarReorganizacaoSlides() {
  const m = estadoPainel.musicaAtiva;
  if (!m || !Array.isArray(m.estrofes) || !m.estrofes.length) return;
  reorganizando = true;
  musicaReorganizada = m;
  aplicarSelecaoNaFaixa();
}

/** Desliga o arrastar e soltar de imediato (e a seleção que servia para mover em grupo). */
export function sairReorganizacaoSlides() {
  if (!reorganizando && !selecaoSlides.estaAtiva()) return;
  reorganizando = false;
  musicaReorganizada = null;
  limparIndicadoresArrasto();
  arrastoSlides = null;
  selecaoSlides.sair();
  aplicarSelecaoNaFaixa();
}

/** Arrasto em curso: índices a mover e a fresta de destino (0…n) sob o ponteiro. */
let arrastoSlides = null;

function limparIndicadoresArrasto() {
  document
    .querySelectorAll('#slides-grid .slide-chip--soltar-antes, #slides-grid .slide-chip--soltar-depois, #slides-grid .slide-chip--arrastando')
    .forEach((c) => c.classList.remove('slide-chip--soltar-antes', 'slide-chip--soltar-depois', 'slide-chip--arrastando'));
}

/**
 * Fresta de destino sob o ponteiro: metade esquerda de um chip = antes dele, metade direita
 * = depois. O preto final (e o vazio da grelha) = fim da música.
 */
function frestaSobPonteiro(ev, n) {
  const chip = ev.target?.closest?.('.slide-chip');
  if (!chip || chip.classList.contains('slide-chip--preto')) {
    return { destino: n, chip: document.querySelector('#slides-grid .slide-chip--preto'), lado: 'antes' };
  }
  const i = Number(chip.dataset.i);
  const r = chip.getBoundingClientRect();
  const antes = ev.clientX < r.left + r.width / 2;
  return { destino: antes ? i : i + 1, chip, lado: antes ? 'antes' : 'depois' };
}

function configurarArrastoReorganizar() {
  const grid = document.getElementById('slides-grid');
  if (!grid) return;
  grid.addEventListener('dragstart', (ev) => {
    const chip = ev.target?.closest?.('.slide-chip');
    const est = estadoPainel.musicaAtiva?.estrofes;
    if (!reorganizando || !chip || chip.classList.contains('slide-chip--preto') || !Array.isArray(est)) {
      ev.preventDefault();
      return;
    }
    const i = Number(chip.dataset.i);
    /* Arrastar um slide marcado leva a seleção inteira; um slide fora dela vai sozinho. */
    const indices = selecaoSlides.estaAtiva() && selecaoSlides.contem(i) ? selecaoSlides.indices() : [i];
    arrastoSlides = { indices, destino: null };
    fecharMenuContextoSlideStrip();
    try {
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', `slides:${indices.map((k) => k + 1).join(',')}`);
    } catch (_) {
      // intencional — dataTransfer opcional
    }
    for (const k of indices) grid.querySelector(`.slide-chip[data-i="${k}"]`)?.classList.add('slide-chip--arrastando');
  });
  grid.addEventListener('dragover', (ev) => {
    if (!reorganizando || !arrastoSlides) return;
    ev.preventDefault();
    try {
      ev.dataTransfer.dropEffect = 'move';
    } catch (_) {
      // intencional
    }
    const n = estadoPainel.musicaAtiva?.estrofes?.length ?? 0;
    const alvo = frestaSobPonteiro(ev, n);
    if (alvo.destino === arrastoSlides.destino && alvo.chip?.classList.contains(`slide-chip--soltar-${alvo.lado}`)) return;
    arrastoSlides.destino = alvo.destino;
    grid
      .querySelectorAll('.slide-chip--soltar-antes, .slide-chip--soltar-depois')
      .forEach((c) => c.classList.remove('slide-chip--soltar-antes', 'slide-chip--soltar-depois'));
    alvo.chip?.classList.add(`slide-chip--soltar-${alvo.lado}`);
  });
  grid.addEventListener('drop', (ev) => {
    if (!arrastoSlides) return;
    ev.preventDefault();
    const { indices } = arrastoSlides;
    const n = estadoPainel.musicaAtiva?.estrofes?.length ?? 0;
    const destino = frestaSobPonteiro(ev, n).destino;
    arrastoSlides = null;
    limparIndicadoresArrasto();
    if (reorganizando) void moverSlidesDaFaixa(indices, destino);
  });
  grid.addEventListener('dragend', () => {
    arrastoSlides = null;
    limparIndicadoresArrasto();
  });
}

/** Aplica o movimento, reajusta ativo/seleção, reenvia às telas e grava a nova ordem. */
async function moverSlidesDaFaixa(indices, destino) {
  const m = estadoPainel.musicaAtiva;
  if (!m || !Array.isArray(m.estrofes)) return;
  const r = moverEstrofes(m.estrofes, indices, destino, estadoPainel.estrofeAtiva);
  if (!r) return;
  m.estrofes.splice(0, m.estrofes.length, ...r.estrofes);
  estadoPainel.estrofeAtiva = r.estrofeAtiva;
  if (selecaoSlides.estaAtiva()) {
    selecaoSlides.redefinirTotal(m.estrofes.length, selecaoSlides.indices().map((i) => r.mapa[i]));
  }
  renderEstrofesEditor();
  renderSlidesStrip();
  atualizarPreviewOperador();
  marcacaoEstrofeEditor();
  reenviarMusicaProjetadaAposReindexar();
  await persistirMantendoSelecao();
}

export function sairSelecaoSlides() {
  if (!selecaoSlides.estaAtiva()) return;
  selecaoSlides.sair();
  aplicarSelecaoNaFaixa();
}

/**
 * Pinta a seleção nos chips e atualiza a barra «N selecionados». Corre também no ramo rápido
 * da faixa (`atualizarSomenteAtivoFaixaSlides`), que não recria os chips.
 */
function aplicarSelecaoNaFaixa() {
  const grid = document.getElementById('slides-grid');
  const m = estadoPainel.musicaAtiva;
  if (selecaoSlides.estaAtiva()) {
    const n = Array.isArray(m?.estrofes) ? m.estrofes.length : -1;
    if (gravandoPelaFaixa && m) selecaoSlides.rechavear(m);
    selecaoSlides.sincronizar(m, n);
  }
  if (reorganizando) {
    if (gravandoPelaFaixa && m) musicaReorganizada = m;
    if (!m || m !== musicaReorganizada || !ehModoSlidesOperador()) {
      reorganizando = false;
      musicaReorganizada = null;
    }
  }
  const ativa = selecaoSlides.estaAtiva();
  if (grid) {
    grid.classList.toggle('slides-grid--selecionando', ativa);
    grid.classList.toggle('slides-grid--reorganizando', reorganizando);
    grid.querySelectorAll('.slide-chip').forEach((chip) => {
      const arrastavel = reorganizando && !chip.classList.contains('slide-chip--preto');
      chip.draggable = arrastavel;
      if (arrastavel) chip.setAttribute('aria-roledescription', 'slide arrastável');
      else chip.removeAttribute('aria-roledescription');
    });
    grid.querySelectorAll('.slide-chip:not(.slide-chip--preto)').forEach((chip) => {
      const i = Number(chip.dataset.i);
      const marcado = ativa && selecaoSlides.contem(i);
      chip.classList.toggle('slide-chip--selecionado', marcado);
      if (ativa) chip.setAttribute('aria-pressed', marcado ? 'true' : 'false');
      else chip.removeAttribute('aria-pressed');
    });
  }
  const barraReorg = document.getElementById('slides-reorg-bar');
  if (barraReorg) barraReorg.hidden = !reorganizando;
  const barra = document.getElementById('slides-selecao-bar');
  if (barra) {
    barra.hidden = !ativa;
    const qtd = selecaoSlides.tamanho();
    const cont = document.getElementById('slides-selecao-contagem');
    if (cont) {
      cont.textContent =
        qtd === 0 ? 'Nenhum selecionado' : qtd === 1 ? '1 selecionado' : `${qtd} selecionados`;
    }
    const btnExc = document.getElementById('slides-selecao-excluir');
    if (btnExc) {
      const total = Array.isArray(m?.estrofes) ? m.estrofes.length : 0;
      btnExc.disabled = qtd === 0 || qtd >= total;
      btnExc.title = qtd > 0 && qtd >= total ? 'É necessário pelo menos um slide.' : '';
    }
  }
}

/* ── Duplicar ─────────────────────────────────────────────────────── */

/**
 * Reenvia a música às telas depois de os índices mudarem, para o servidor não ficar com
 * o array de estrofes antigo (próximo slide, M3). Não mexe em histórico nem na seleção.
 */
function reenviarMusicaProjetadaAposReindexar() {
  if (!estadoPainel.projecaoMusicaEmitidaNoServidor || !projecao.pronta() || !estadoPainel.musicaAtiva) return;
  if (!(estadoPainel.estrofeAtiva >= 0)) return;
  projecao.enviar('exibir_musica', montarPayloadExibirMusica(estadoPainel.estrofeAtiva));
}

async function duplicarSlideDaFaixa(slideIndex) {
  const m = estadoPainel.musicaAtiva;
  if (!m || !Array.isArray(m.estrofes)) return;
  const r = duplicarEstrofeNoIndice(m.estrofes, slideIndex, estadoPainel.estrofeAtiva);
  if (!r) return;
  const ativaAntes = estadoPainel.estrofeAtiva;
  m.estrofes.splice(0, m.estrofes.length, ...r.estrofes);
  estadoPainel.estrofeAtiva = r.estrofeAtiva;
  if (selecaoSlides.estaAtiva()) {
    selecaoSlides.redefinirTotal(m.estrofes.length, remapearIndicesAposDuplicar(selecaoSlides.indices(), r.indiceCopia));
  }
  renderEstrofesEditor();
  renderSlidesStrip();
  atualizarPreviewOperador();
  marcacaoEstrofeEditor();
  /* Só os índices a partir da cópia mudaram; se o ativo ficou antes dela o servidor ainda
     aponta para o slide certo, mas o array dele está velho — reenviar mesmo assim. */
  if (ativaAntes !== r.estrofeAtiva || estadoPainel.projecaoMusicaEmitidaNoServidor) {
    reenviarMusicaProjetadaAposReindexar();
  }
  await persistirMantendoSelecao();
}

export function fecharSlideQuickEditModal() {
  const bd = document.getElementById('slide-quick-edit-backdrop');
  if (bd) {
    bd.hidden = true;
    bd.setAttribute('aria-hidden', 'true');
    bd.classList.remove('slide-quick-edit--arrastavel');
  }
  slideQuickEditIndex = null;
  const projRow = document.getElementById('slide-quick-edit-proj-row');
  if (projRow) projRow.hidden = true;
  resetarPosicaoDialogQuickEdit();
}

/** Limpa posição fixa do diálogo (volta ao centro do flex no próximo abrir). */
function resetarPosicaoDialogQuickEdit() {
  const dialog = document.querySelector('#slide-quick-edit-backdrop .slide-quick-edit-dialog');
  if (!dialog) return;
  dialog.style.position = '';
  dialog.style.left = '';
  dialog.style.top = '';
  dialog.style.width = '';
  dialog.style.margin = '';
  dialog.style.maxWidth = '';
}

/**
 * Índice 0-based do slide no telão (ou `estrofes.length` = tela preta).
 * Independente do slide aberto no modal de edição rápida.
 */
function indiceEstrofeProjetadaNoTelao() {
  if (!estadoPainel.musicaAtiva || !Array.isArray(estadoPainel.musicaAtiva.estrofes)) return null;
  if (!estadoPainel.projecaoMusicaEmitidaNoServidor) return null;
  const e = estadoPainel.estadoServidor;
  if (!e || e.tipo !== 'musica') return null;
  if (e.musicaId != null && estadoPainel.musicaAtiva.id != null && Number(e.musicaId) !== Number(estadoPainel.musicaAtiva.id)) {
    return null;
  }
  if (e.slidePretoFinal) return estadoPainel.musicaAtiva.estrofes.length;
  const idx = Number(e.estrofeIndex);
  return Number.isFinite(idx) ? idx : null;
}

/** Atualiza o rodapé «Slide projetado» / PRÓXIMO SLIDE do modal de edição rápida (só modo Slide). */
function atualizarUiProjecaoQuickEdit() {
  const row = document.getElementById('slide-quick-edit-proj-row');
  const status = document.getElementById('slide-quick-edit-proj-status');
  const btn = document.getElementById('slide-quick-edit-next-proj');
  const btnAnt = document.getElementById('slide-quick-edit-prev-proj');
  if (!row || !status || !btn) return;
  const emSlide = ehModoSlidesOperador();
  row.hidden = !emSlide;
  if (!emSlide) return;
  const nEst = estadoPainel.musicaAtiva?.estrofes?.length ?? 0;
  const idx = indiceEstrofeProjetadaNoTelao();
  if (idx == null || nEst <= 0) {
    status.textContent = 'Slide projetado: —';
    btn.disabled = true;
    if (btnAnt) btnAnt.disabled = true;
    return;
  }
  const idxMaxPreto = nEst;
  /* Da tela preta final o «Anterior» volta ao último slide; do primeiro não há para onde ir. */
  if (btnAnt) btnAnt.disabled = idx <= 0;
  if (idx >= idxMaxPreto) {
    status.textContent = 'Slide projetado: tela preta';
    btn.disabled = true;
    return;
  }
  status.textContent = `Slide projetado: ${idx + 1}`;
  btn.disabled = false;
}

/**
 * Avança só a projeção no telão. Não fecha o modal nem troca o slide em edição.
 */
function avancarProjecaoDoQuickEdit() {
  if (!ehModoSlidesOperador()) return;
  if (!estadoPainel.musicaAtiva || !Array.isArray(estadoPainel.musicaAtiva.estrofes) || !estadoPainel.musicaAtiva.estrofes.length) return;
  if (!projecao.pronta() || !estadoPainel.projecaoMusicaEmitidaNoServidor) return;
  const idxMaxPreto = estadoPainel.musicaAtiva.estrofes.length;
  const base = indiceEstrofeProjetadaNoTelao();
  if (base == null || !Number.isFinite(base)) return;
  const prox = Math.min(idxMaxPreto, base + 1);
  if (prox === base) {
    atualizarUiProjecaoQuickEdit();
    return;
  }
  /* Só emite ao telão — sem `exibirEstrofe`, para não alterar seleção nem o texto do modal. */
  emitirEstrofeAoServidor(prox);
  atualizarUiProjecaoQuickEdit();
}

/**
 * Recua só a projeção no telão (espelho de `avancarProjecaoDoQuickEdit`). Não fecha o
 * modal nem troca o slide em edição.
 */
function retrocederProjecaoDoQuickEdit() {
  if (!ehModoSlidesOperador()) return;
  if (!estadoPainel.musicaAtiva || !Array.isArray(estadoPainel.musicaAtiva.estrofes) || !estadoPainel.musicaAtiva.estrofes.length) return;
  if (!projecao.pronta() || !estadoPainel.projecaoMusicaEmitidaNoServidor) return;
  const idxMaxPreto = estadoPainel.musicaAtiva.estrofes.length;
  const base = indiceEstrofeProjetadaNoTelao();
  if (!Number.isFinite(base)) return;
  const ant = Math.max(0, Math.min(idxMaxPreto, base) - 1);
  if (ant === base) {
    atualizarUiProjecaoQuickEdit();
    return;
  }
  emitirEstrofeAoServidor(ant);
  atualizarUiProjecaoQuickEdit();
}

export function abrirSlideQuickEditModal(slideIndex) {
  if (!estadoPainel.musicaAtiva || slideIndex < 0 || slideIndex >= estadoPainel.musicaAtiva.estrofes.length) return;
  fecharMenuContextoSlideStrip();
  slideQuickEditIndex = slideIndex;
  document.getElementById('slide-quick-edit-num').textContent = String(slideIndex + 1);
  document.getElementById('slide-quick-edit-ta').value = estadoPainel.musicaAtiva.estrofes[slideIndex] ?? '';
  const bd = document.getElementById('slide-quick-edit-backdrop');
  resetarPosicaoDialogQuickEdit();
  bd.classList.toggle('slide-quick-edit--arrastavel', ehModoSlidesOperador());
  bd.hidden = false;
  bd.setAttribute('aria-hidden', 'false');
  atualizarUiProjecaoQuickEdit();
  setTimeout(() => {
    const ta = document.getElementById('slide-quick-edit-ta');
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }, 50);
}

async function confirmarSlideQuickEdit() {
  const idx = slideQuickEditIndex;
  if (idx === null || !estadoPainel.musicaAtiva) return;
  const ta = document.getElementById('slide-quick-edit-ta');
  aplicarSeparacaoEstrofesPorLinhasVaziasNoIndice(idx, ta.value, { emitSocket: true });
  fecharSlideQuickEditModal();
  await persistirMantendoSelecao();
}

export function fecharSlideDeleteConfirmModal() {
  indicesExclusaoPendente = [];
  const delBd = document.getElementById('slide-delete-confirm-backdrop');
  if (delBd) {
    delBd.hidden = true;
    delBd.setAttribute('aria-hidden', 'true');
  }
}

/** Índices (0-based) à espera da confirmação no modal de exclusão. */
let indicesExclusaoPendente = [];

function listarNumerosSlides(indices) {
  const nums = indices.map((i) => String(i + 1));
  if (nums.length <= 1) return nums.join('');
  return `${nums.slice(0, -1).join(', ')} e ${nums[nums.length - 1]}`;
}

/**
 * Pede confirmação para excluir os slides `indices` (um ou vários). Base única da exclusão:
 * menu de contexto, barra da seleção e botão «Excluir slide» da edição rápida.
 */
function pedirExclusaoSlides(indices) {
  const est = estadoPainel.musicaAtiva?.estrofes;
  if (!Array.isArray(est)) return;
  const alvos = normalizarIndicesExclusao(indices, est.length);
  if (!alvos.length) return;
  if (est.length - alvos.length < 1) {
    alert('É necessário pelo menos uma estrofe.');
    return;
  }
  const delBd = document.getElementById('slide-delete-confirm-backdrop');
  if (!delBd) return;
  indicesExclusaoPendente = alvos;
  const varios = alvos.length > 1;
  const h = document.getElementById('slide-delete-confirm-heading');
  if (h) h.textContent = varios ? `Excluir ${alvos.length} slides?` : 'Excluir este slide?';
  const txt = document.getElementById('slide-delete-confirm-texto');
  if (txt) {
    txt.textContent = varios
      ? `Os slides ${listarNumerosSlides(alvos)} serão removidos. A música ficará com menos ${alvos.length} slides e será gravada no servidor.`
      : `O slide ${alvos[0] + 1} será removido. A música ficará com menos um slide e será gravada no servidor.`;
  }
  const btn = document.getElementById('slide-delete-confirm-excluir');
  if (btn) btn.textContent = varios ? 'Excluir slides' : 'Excluir slide';
  delBd.hidden = false;
  delBd.setAttribute('aria-hidden', 'false');
}

async function executarExclusaoSlideConfirmada() {
  const m = estadoPainel.musicaAtiva;
  const pendentes = indicesExclusaoPendente;
  indicesExclusaoPendente = [];
  if (!m || !Array.isArray(m.estrofes) || !pendentes.length) {
    fecharSlideDeleteConfirmModal();
    return;
  }
  const r = excluirEstrofesNosIndices(m.estrofes, pendentes, estadoPainel.estrofeAtiva);
  if (!r) {
    alert('É necessário pelo menos uma estrofe.');
    fecharSlideDeleteConfirmModal();
    return;
  }

  m.estrofes.splice(0, m.estrofes.length, ...r.estrofes);
  estadoPainel.estrofeAtiva = r.estrofeAtiva;

  /* Seleção: o que foi excluído sai; o resto acompanha as novas posições. Sem nada marcado
     (ex.: acabou de excluir a seleção inteira) o modo termina. */
  if (selecaoSlides.estaAtiva()) {
    const restantes = remapearIndicesAposExclusao(selecaoSlides.indices(), r.removidos);
    if (restantes.length) selecaoSlides.redefinirTotal(m.estrofes.length, restantes);
    else selecaoSlides.sair();
  }

  fecharSlideDeleteConfirmModal();
  fecharSlideQuickEditModal();
  renderEstrofesEditor();
  renderSlidesStrip();
  atualizarPreviewOperador();
  marcacaoEstrofeEditor();

  if (
    estadoPainel.projecaoMusicaEmitidaNoServidor &&
    projecao.pronta() &&
    estadoPainel.musicaAtiva &&
    estadoPainel.estrofeAtiva >= 0
  ) {
    emitirEstrofeAoServidor(estadoPainel.estrofeAtiva);
  }

  await persistirMantendoSelecao();
}

function excluirSlideEdicaoRapida() {
  const idx = slideQuickEditIndex;
  if (idx === null || !estadoPainel.musicaAtiva) return;
  pedirExclusaoSlides([idx]);
}

export function setupSlidesStripContextMenuEEdicaoRapida() {
  const bd = document.getElementById('slide-quick-edit-backdrop');
  document.getElementById('slide-quick-edit-cancel')?.addEventListener('click', () => fecharSlideQuickEditModal());
  document.getElementById('slide-quick-edit-save')?.addEventListener('click', () => confirmarSlideQuickEdit());
  document.getElementById('slide-quick-edit-delete')?.addEventListener('click', () => excluirSlideEdicaoRapida());
  document.getElementById('slide-quick-edit-next-proj')?.addEventListener('click', () => avancarProjecaoDoQuickEdit());
  document.getElementById('slide-quick-edit-prev-proj')?.addEventListener('click', () => retrocederProjecaoDoQuickEdit());
  /**
   * Só fecha ao clicar «no escuro»: mousedown + mouseup no próprio backdrop.
   * Sem isto, arrastar seleção da textarea para fora termina no backdrop — o navegador
   * sintetiza click no backdrop e fecha o modal inadvertidamente.
   */
  let slideQuickBackdropPointerDown = false;
  bd?.addEventListener('pointerdown', (e) => {
    slideQuickBackdropPointerDown = e.target === bd;
  });
  bd?.addEventListener('pointerup', (e) => {
    if (slideQuickBackdropPointerDown && e.target === bd) fecharSlideQuickEditModal();
    slideQuickBackdropPointerDown = false;
  });
  bd?.addEventListener('pointercancel', () => {
    slideQuickBackdropPointerDown = false;
  });
  document.getElementById('slide-delete-confirm-cancel')?.addEventListener('click', () => fecharSlideDeleteConfirmModal());
  document.getElementById('slide-delete-confirm-excluir')?.addEventListener('click', () => executarExclusaoSlideConfirmada());
  document.getElementById('slides-selecao-excluir')?.addEventListener('click', () => pedirExclusaoSlides(selecaoSlides.indices()));
  document.getElementById('slides-selecao-concluir')?.addEventListener('click', () => sairSelecaoSlides());
  document.getElementById('slides-reorg-concluir')?.addEventListener('click', () => sairReorganizacaoSlides());
  configurarArrastoReorganizar();
  /* Sair do modo Slides — por qualquer caminho (Home, Bíblia, Mídias, DOCS, botão Slide) —
     desliga logo a reorganização e a seleção, sem esperar o próximo render da faixa. */
  new MutationObserver(() => {
    if (!ehModoSlidesOperador() && (reorganizando || selecaoSlides.estaAtiva())) sairReorganizacaoSlides();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  /*
   * Escape com o menu do slide aberto só fecha o menu; com Reorganizar ligado, desliga-o
   * (e a seleção); com só a seleção múltipla ativa, sai dela. Fase de captura, para correr antes do atalho global — onde Escape no modo Slides
   * encerra a projeção e descarrega a música. Com modal, outro menu ou campo de texto à
   * frente, o Escape é deles.
   */
  window.addEventListener(
    'keydown',
    (e) => {
      const t = e.target;
      const emCampo =
        !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const haModal = !!document.querySelector(
        '.slide-quick-edit-backdrop:not([hidden]), #app-dialog-overlay:not([hidden])'
      );
      /* Ctrl/⌘+A com a faixa à vista: seleciona todos os slides (não o texto da página). */
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key === 'a' || e.key === 'A') &&
        !emCampo &&
        !haModal &&
        faixaComSlidesVisivel()
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        fecharMenuContextoSlideStrip();
        selecionarTodosSlides();
        return;
      }
      if (e.key !== 'Escape') return;
      if (menuContextoSlideStrip.estaAberto()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        fecharMenuContextoSlideStrip();
        return;
      }
      if (!selecaoSlides.estaAtiva() && !reorganizando) return;
      if (haModal || document.querySelector('.menu-flutuante:not([hidden])')) return;
      if (emCampo) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (reorganizando) sairReorganizacaoSlides();
      else sairSelecaoSlides();
    },
    true
  );
  configurarArrasteDialogQuickEdit();
}

/**
 * Arrastar o modal de edição rápida pelo título — só no modo Slide.
 * Textarea, botões e restante do conteúdo não iniciam o arraste.
 */
function configurarArrasteDialogQuickEdit() {
  const heading = document.getElementById('slide-quick-edit-heading');
  const dialog = document.querySelector('#slide-quick-edit-backdrop .slide-quick-edit-dialog');
  if (!heading || !dialog) return;

  let arrasto = null;

  function clampar(left, top) {
    const pad = 8;
    const w = dialog.offsetWidth;
    const h = dialog.offsetHeight;
    const maxL = Math.max(pad, window.innerWidth - w - pad);
    const maxT = Math.max(pad, window.innerHeight - h - pad);
    return {
      left: Math.min(Math.max(pad, left), maxL),
      top: Math.min(Math.max(pad, top), maxT),
    };
  }

  heading.addEventListener('pointerdown', (e) => {
    if (!ehModoSlidesOperador()) return;
    if (e.button != null && e.button !== 0) return;
    const bd = document.getElementById('slide-quick-edit-backdrop');
    if (!bd || bd.hidden || !bd.classList.contains('slide-quick-edit--arrastavel')) return;
    e.preventDefault();
    const rect = dialog.getBoundingClientRect();
    dialog.style.position = 'fixed';
    dialog.style.left = `${rect.left}px`;
    dialog.style.top = `${rect.top}px`;
    dialog.style.width = `${rect.width}px`;
    dialog.style.maxWidth = 'none';
    dialog.style.margin = '0';
    arrasto = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origLeft: rect.left,
      origTop: rect.top,
    };
    try {
      heading.setPointerCapture(e.pointerId);
    } catch (_) {
      // intencional — captura opcional
    }
  });

  heading.addEventListener('pointermove', (e) => {
    if (!arrasto || e.pointerId !== arrasto.pointerId) return;
    const pos = clampar(
      arrasto.origLeft + (e.clientX - arrasto.startX),
      arrasto.origTop + (e.clientY - arrasto.startY)
    );
    dialog.style.left = `${pos.left}px`;
    dialog.style.top = `${pos.top}px`;
  });

  const encerrar = (e) => {
    if (!arrasto) return;
    if (e && e.pointerId != null && e.pointerId !== arrasto.pointerId) return;
    arrasto = null;
  };
  heading.addEventListener('pointerup', encerrar);
  heading.addEventListener('pointercancel', encerrar);
}
