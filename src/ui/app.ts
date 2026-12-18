/**
 * APLICAÇÃO: monta a página e coordena arquivos, Worker e armazenamento.
 *
 * Fluxo:
 * 1. a pessoa arrasta (ou escolhe) um ou mais TXT;
 * 2. cada arquivo vai para o Worker, que devolve a análise;
 * 3. a análise entra na lista de arquivos;
 * 4. se "Manter neste computador" estiver ligado, a análise é salva no IndexedDB.
 * Opcional: o botão "Importar do Google Drive" (só aparece se as chaves do Google
 * estiverem configuradas) baixa o TXT do Drive para o navegador e segue o mesmo fluxo.
 *
 * Dois módulos, escolhidos no cabeçalho, usam os mesmos arquivos:
 * - VALIDADOR (antes de transmitir): saúde do arquivo, erros e onde corrigir;
 * - PAINEL DO LIVRO CAIXA (arquivos já transmitidos): visão gráfica para decisão;
 * - PROJEÇÕES (simulação): LCDPR + títulos em aberto do Protheus (.xlsx). Planilha .xlsx
 *   arrastada na área dos TXT também vai para lá.
 */
import { formatarCpfCnpj } from '../domain/documentos';
import type { ResultadoAnalise, Semaforo } from '../parser/modelo';
import { analisarArquivo } from '../workers/cliente';
import { lerConfigGoogle } from '../config/google';
import { desconectarGoogle, importarDoDrive, prepararGoogle } from '../drive/googleDrive';
import {
  apagarTudo,
  carregarAnalises,
  definirPreferenciaManterDados,
  preferenciaManterDados,
  removerAnalise,
  salvarAnalise,
  carregarAjustes,
  carregarCenarios,
  carregarAjustesCaixa,
  salvarAjustes,
  salvarCenarios,
  salvarAjustesCaixa,
  carregarConfigProjecao,
  salvarConfigProjecao,
} from './armazenamento';
import { mesclarConfigSalva, novaConfigProjecao } from '../domain/projecao';
import { importarPlanilhas, montarProjecoes, novoEstadoProjecoes, type EstadoProjecoes } from './projecoes/modulo';
import { esc, numeroBR, recolherExplicacoes } from './html';
import { iconeArquivo, iconeBroto, iconeCadeado, iconeDrive, iconeFechar, iconeLixeira } from './icones';
import { montarSaudeArquivo } from './saudeArquivo';
import { imprimirValidador } from '../report/impressao';
import { montarPainel, novoEstadoPainel, type EstadoPainel } from './painel/modulo';

type Modulo = 'validador' | 'painel' | 'projecoes';

const ROTULO_SEMAFORO: Record<Semaforo, string> = {
  verde: 'Saudável',
  amarelo: 'Com alertas',
  vermelho: 'Com erros',
};

interface Estado {
  analises: Map<string, ResultadoAnalise>;
  selecionada: string | null;
  manterDados: boolean;
  modulo: Modulo;
  painel: EstadoPainel;
  projecoes: EstadoProjecoes;
}

/** Chaves do Google lidas no build (null = recurso desligado; o build já barrou configuração errada). */
const configGoogle = lerConfigGoogle({
  VITE_GOOGLE_CLIENT_ID: import.meta.env.VITE_GOOGLE_CLIENT_ID,
  VITE_GOOGLE_API_KEY: import.meta.env.VITE_GOOGLE_API_KEY,
  VITE_GOOGLE_NUMERO_PROJETO: import.meta.env.VITE_GOOGLE_NUMERO_PROJETO,
});
const google = configGoogle.estado === 'ok' ? configGoogle.config : null;

/** Chave do arquivo: produtor + ano. Reenviar o mesmo produtor/ano substitui a análise anterior. */
function chaveDe(r: ResultadoAnalise): string {
  const ab = r.arquivo.abertura;
  return ab?.cpf && r.arquivo.anoBase ? `${ab.cpf}-${r.arquivo.anoBase}` : `arquivo:${r.arquivo.nomeArquivo}`;
}

export function iniciarApp(raiz: HTMLElement): void {
  const estado: Estado = {
    analises: new Map(),
    selecionada: null,
    manterDados: preferenciaManterDados(),
    modulo: 'validador',
    painel: novoEstadoPainel(),
    projecoes: novoEstadoProjecoes(novaConfigProjecao()),
  };
  // Configuração das Projeções (vínculo filial → CPF, naturezas): mesma regra, só com "Manter".
  estado.projecoes.aoMudarConfig = (config) => {
    if (estado.manterDados) void salvarConfigProjecao(config);
  };
  // Cenários do simulador de IRPF: gravados no navegador só com "Manter" ligado.
  estado.painel.plano.cenariosGuardados = () => estado.manterDados;
  estado.painel.plano.aoMudarCenarios = (lista) => {
    if (estado.manterDados) void salvarCenarios(lista);
  };
  // Ajustes do Livro Caixa após análise (Planejamento e Projeções): mesma regra.
  estado.painel.plano.aoMudarAjustesCaixa = (lista) => {
    if (estado.manterDados) void salvarAjustesCaixa(lista);
  };
  // Reclassificação de naturezas de despesa: mesma regra (só com "Manter" ligado).
  estado.painel.aoMudarAjustes = (ajustes) => {
    if (estado.manterDados) void salvarAjustes(ajustes);
  };

  raiz.innerHTML = `
    <header class="cabecalho">
      <h1>Painel LCDPR <span class="marca">· Grupo Paraná</span></h1>
      <nav class="modulos" aria-label="Módulos">
        <button type="button" data-modulo="validador" aria-pressed="true">Validador<small>antes de transmitir</small></button>
        <button type="button" data-modulo="painel" aria-pressed="false">Painel do Livro Caixa<small>arquivos transmitidos</small></button>
        <button type="button" data-modulo="projecoes" aria-pressed="false">Projeções<small>simulação com o Protheus</small></button>
      </nav>
      <span id="semaforo-topo" class="semaforo" hidden></span>
      <button type="button" class="botao-perigo" id="apagar-tudo">${iconeLixeira}Apagar dados deste computador</button>
    </header>
    <div class="faixa-sigilo" role="note">
      ${iconeCadeado}
      <p>
        <strong>Os arquivos são lidos só neste navegador; nada é enviado para servidor algum.</strong>
        Não use o painel em computador compartilhado ou público.
      </p>
      <label class="interruptor">
        <input type="checkbox" id="manter-dados" ${estado.manterDados ? 'checked' : ''} />
        <span>Manter as análises neste computador</span>
      </label>
    </div>
    <main>
      <section class="card">
        <label class="area-arquivo" id="area-arquivo">
          ${iconeBroto}
          <strong>Arraste aqui um ou mais arquivos TXT do LCDPR</strong>
          <p>ou clique para escolher no computador</p>
          <input id="entrada-arquivo" type="file" accept=".txt,text/plain,.xlsx" multiple hidden />
        </label>
        ${
          google
            ? `<div class="origem-drive">
                 <span>ou</span>
                 <button type="button" class="botao-sec" id="importar-drive">${iconeDrive}Importar do Google Drive</button>
               </div>`
            : ''
        }
        <p id="status" class="status" role="status" aria-live="polite"></p>
      </section>
      <div id="modulo-validador">
        <section id="lista-arquivos" class="lista-arquivos" aria-label="Arquivos analisados"></section>
        <section id="aba-saude" class="aba"></section>
      </div>
      <div id="modulo-painel" class="aba" hidden></div>
      <div id="modulo-projecoes" class="aba" hidden></div>
    </main>
    <footer class="rodape-versao">Versão ${__VERSAO__}. Se algo parecer antigo, recarregue a página (Ctrl+Shift+R).</footer>
  `;

  // Textos explicativos longos ficam recolhidos ("Saiba mais"), em qualquer módulo e a cada redesenho.
  const principal = raiz.querySelector<HTMLElement>('main')!;
  let agendado = false;
  new MutationObserver(() => {
    if (agendado) return;
    agendado = true;
    queueMicrotask(() => {
      agendado = false;
      recolherExplicacoes(principal);
    });
  }).observe(principal, { childList: true, subtree: true });

  const status = raiz.querySelector<HTMLParagraphElement>('#status')!;
  const lista = raiz.querySelector<HTMLElement>('#lista-arquivos')!;
  const aba = raiz.querySelector<HTMLElement>('#aba-saude')!;
  const semaforoTopo = raiz.querySelector<HTMLSpanElement>('#semaforo-topo')!;
  const area = raiz.querySelector<HTMLLabelElement>('#area-arquivo')!;
  const entrada = raiz.querySelector<HTMLInputElement>('#entrada-arquivo')!;
  const manter = raiz.querySelector<HTMLInputElement>('#manter-dados')!;
  const moduloValidador = raiz.querySelector<HTMLElement>('#modulo-validador')!;
  const moduloPainel = raiz.querySelector<HTMLElement>('#modulo-painel')!;
  const moduloProjecoes = raiz.querySelector<HTMLElement>('#modulo-projecoes')!;
  const produtoresCarregados = (): { cpf: string; nome: string }[] => {
    const m = new Map<string, string>();
    for (const r of estado.analises.values()) if (r.arquivo.abertura?.cpf) m.set(r.arquivo.abertura.cpf, r.arquivo.abertura.nome);
    return [...m.entries()].map(([cpf, nome]) => ({ cpf, nome }));
  };

  // ---- Desenho -------------------------------------------------------------------
  const desenhar = (): void => {
    const noPainel = estado.modulo === 'painel';
    const nasProjecoes = estado.modulo === 'projecoes';
    moduloValidador.hidden = noPainel || nasProjecoes;
    moduloPainel.hidden = !noPainel;
    moduloProjecoes.hidden = !nasProjecoes;
    raiz.querySelectorAll<HTMLButtonElement>('button[data-modulo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modulo === estado.modulo)));
    if (nasProjecoes) {
      semaforoTopo.hidden = true;
      moduloPainel.innerHTML = '';
      montarProjecoes(moduloProjecoes, [...estado.analises.values()], estado.projecoes, estado.painel.plano);
      return;
    }
    moduloProjecoes.innerHTML = '';
    if (noPainel) {
      semaforoTopo.hidden = true;
      montarPainel(moduloPainel, [...estado.analises.values()], estado.painel, () => irPara('validador'));
      return;
    }
    moduloPainel.innerHTML = '';

    const itens = [...estado.analises.entries()].sort(([, a], [, b]) =>
      (a.arquivo.abertura?.nome ?? '').localeCompare(b.arquivo.abertura?.nome ?? '') ||
      (a.arquivo.anoBase ?? 0) - (b.arquivo.anoBase ?? 0),
    );
    lista.innerHTML = itens
      .map(([chave, r]) => {
        const ab = r.arquivo.abertura;
        const ativo = chave === estado.selecionada;
        return `
          <article class="cartao-arquivo ${ativo ? 'ativo' : ''}">
            <button type="button" class="selecionar" data-chave="${esc(chave)}" aria-pressed="${ativo}">
              <span class="icone-arquivo">${iconeArquivo}</span>
              <span class="dados">
                <strong title="${esc(ab?.nome ?? r.arquivo.nomeArquivo)}">${esc(ab?.nome ?? r.arquivo.nomeArquivo)}</strong>
                <span class="linha-dado">${esc(ab ? `CPF ${formatarCpfCnpj(ab.cpf)}` : r.arquivo.nomeArquivo)}</span>
                <span class="linha-dado">Ano-base <strong class="num">${esc(r.arquivo.anoBase ?? '?')}</strong> · ${numeroBR(r.arquivo.lancamentos.length)} lançamentos</span>
                <span class="semaforo semaforo-${r.saude.semaforo}">${ROTULO_SEMAFORO[r.saude.semaforo]}</span>
              </span>
            </button>
            <button type="button" class="remover" data-remover="${esc(chave)}" aria-label="Remover ${esc(r.arquivo.nomeArquivo)} da lista">${iconeFechar}</button>
          </article>`;
      })
      .join('');

    const sel = estado.selecionada ? estado.analises.get(estado.selecionada) : undefined;
    if (sel) {
      semaforoTopo.hidden = false;
      semaforoTopo.className = `semaforo semaforo-${sel.saude.semaforo}`;
      semaforoTopo.textContent = `Saúde do arquivo: ${ROTULO_SEMAFORO[sel.saude.semaforo]}`;
      montarSaudeArquivo(aba, sel);
      aba.querySelector<HTMLButtonElement>('[data-imprimir="validador"]')?.addEventListener('click', () => imprimirValidador(sel));
    } else {
      semaforoTopo.hidden = true;
      aba.innerHTML = '';
    }
  };

  const irPara = (m: Modulo): void => {
    estado.modulo = m;
    desenhar();
    window.scrollTo({ top: 0 });
  };
  raiz.querySelectorAll<HTMLButtonElement>('button[data-modulo]').forEach((b) => {
    b.addEventListener('click', () => irPara(b.dataset.modulo as Modulo));
  });

  // ---- Arquivos ------------------------------------------------------------------
  const processar = async (lista: FileList | readonly File[] | null, origem = ''): Promise<string[]> => {
    if (!lista || lista.length === 0) return [];
    // Planilhas do Protheus vão para o módulo Projeções (não são LCDPR).
    const todos = Array.from(lista);
    const planilhas = todos.filter((f) => /\.xlsx$/i.test(f.name));
    const arquivos = todos.filter((f) => !/\.xlsx$/i.test(f.name));
    // Os TXT vêm primeiro (abaixo); as planilhas no fim, para já encontrarem os produtores.
    const lerPlanilhas = async (): Promise<string[]> => {
      if (!planilhas.length) return [];
      status.textContent = 'Lendo as planilhas do Protheus...';
      await importarPlanilhas(estado.projecoes, planilhas, produtoresCarregados());
      entrada.value = '';
      irPara('projecoes');
      return [estado.projecoes.mensagem];
    };
    if (!arquivos.length) {
      const msg = await lerPlanilhas();
      status.textContent = msg.join(' ');
      return msg;
    }
    const falhas: string[] = [];
    const substituidos: string[] = [];
    const naoLcdpr: string[] = [];
    let i = 0;
    for (const arq of arquivos) {
      i++;
      status.textContent = `Analisando ${arq.name} (${i} de ${arquivos.length})...`;
      try {
        const r = await analisarArquivo(arq);
        // Sem 0000 e sem lançamentos: provavelmente outro arquivo (extrato, SPED, planilha).
        if (!r.arquivo.abertura && r.arquivo.lancamentos.length === 0) naoLcdpr.push(arq.name);
        const chave = chaveDe(r);
        const anterior = estado.analises.get(chave);
        if (anterior) substituidos.push(`${arq.name} substituiu ${anterior.arquivo.nomeArquivo} (mesmo produtor e ano-base)`);
        estado.analises.set(chave, r);
        estado.selecionada = chave;
        if (estado.manterDados) await salvarAnalise(chave, r);
        desenhar();
      } catch (e) {
        falhas.push(`${arq.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const lidos = arquivos.length - falhas.length;
    const avisos = [
      ...(lidos > 0 ? [`${lidos} arquivo(s) analisado(s)${origem}.`] : []),
      ...(falhas.length ? [`Não foi possível ler: ${falhas.join('; ')}.`] : []),
      ...(naoLcdpr.length ? [`${naoLcdpr.join(', ')} não ${naoLcdpr.length === 1 ? 'parece' : 'parecem'} ser LCDPR (sem o registro 0000): confira se é o arquivo certo.`] : []),
      ...substituidos.map((t) => `${t}.`),
    ];
    avisos.push(...(await lerPlanilhas()));
    status.textContent = avisos.join(' ');
    entrada.value = '';
    return avisos;
  };

  // ---- Google Drive (só quando configurado: ver docs/google-drive.md) ----------------
  const botaoDrive = raiz.querySelector<HTMLButtonElement>('#importar-drive');
  if (google && botaoDrive) {
    // Carrega as bibliotecas do Google ao passar o mouse/teclado no botão, para a
    // janela de login abrir na hora do clique (senão o navegador pode bloqueá-la).
    const aquecer = (): void => void prepararGoogle().catch(() => undefined);
    botaoDrive.addEventListener('pointerenter', aquecer, { once: true });
    botaoDrive.addEventListener('focus', aquecer, { once: true });
    botaoDrive.addEventListener('click', async () => {
      botaoDrive.disabled = true;
      try {
        const { arquivos, falhas } = await importarDoDrive(google, (t) => (status.textContent = t));
        if (!arquivos.length && !falhas.length) {
          status.textContent = 'Nenhum arquivo escolhido no Google Drive.';
          return;
        }
        const avisos = await processar(arquivos, ' do Google Drive');
        if (falhas.length) status.textContent = [`Não foi possível baixar: ${falhas.join('; ')}.`, ...avisos].join(' ');
      } catch (e) {
        status.textContent = `Google Drive: ${e instanceof Error ? e.message : String(e)}.`;
      } finally {
        botaoDrive.disabled = false;
      }
    });
  }

  entrada.addEventListener('change', () => void processar(entrada.files));
  area.addEventListener('dragover', (e) => {
    e.preventDefault();
    area.classList.add('arrastando');
  });
  area.addEventListener('dragleave', () => area.classList.remove('arrastando'));
  area.addEventListener('drop', (e) => {
    e.preventDefault();
    area.classList.remove('arrastando');
    void processar(e.dataTransfer?.files ?? null);
  });

  lista.addEventListener('click', (e) => {
    const alvo = e.target as HTMLElement;
    const sel = alvo.closest<HTMLButtonElement>('button[data-chave]');
    const rem = alvo.closest<HTMLButtonElement>('button[data-remover]');
    if (sel?.dataset.chave) {
      estado.selecionada = sel.dataset.chave;
      desenhar();
    } else if (rem?.dataset.remover) {
      const chave = rem.dataset.remover;
      estado.analises.delete(chave);
      void removerAnalise(chave);
      if (estado.selecionada === chave) estado.selecionada = estado.analises.keys().next().value ?? null;
      desenhar();
    }
  });

  // ---- Privacidade -------------------------------------------------------------------
  manter.addEventListener('change', async () => {
    estado.manterDados = manter.checked;
    definirPreferenciaManterDados(manter.checked);
    if (manter.checked) {
      for (const [chave, r] of estado.analises) await salvarAnalise(chave, r);
      await salvarCenarios(estado.painel.plano.cenarios);
      await salvarAjustesCaixa(estado.painel.plano.ajustesCaixa);
      await salvarAjustes(estado.painel.ajustes);
      await salvarConfigProjecao(estado.projecoes.config);
      status.textContent = 'As análises serão mantidas neste navegador até você apagá-las.';
    } else {
      await apagarTudo();
      status.textContent = 'Nada mais será guardado. As análises salvas foram apagadas deste computador.';
    }
  });

  raiz.querySelector<HTMLButtonElement>('#apagar-tudo')!.addEventListener('click', async () => {
    await apagarTudo();
    if (google) desconectarGoogle();
    estado.analises.clear();
    estado.painel.plano.cenarios = [];
    estado.painel.plano.ajustesCaixa = [];
    estado.painel.ajustes = {};
    estado.projecoes = { ...novoEstadoProjecoes(novaConfigProjecao()), aoMudarConfig: estado.projecoes.aoMudarConfig! };
    estado.selecionada = null;
    estado.manterDados = false;
    manter.checked = false;
    desenhar();
    status.textContent = 'Todos os dados do painel foram apagados deste computador.';
  });

  // ---- Restaura análises salvas (só se a pessoa optou por manter) ----------------------------
  if (estado.manterDados) {
    void carregarCenarios().then((cenarios) => {
      if (cenarios.length) estado.painel.plano.cenarios = cenarios;
    });
    void carregarAjustesCaixa().then((lista) => {
      // Junta com o que já foi digitado nesta página antes de a leitura terminar.
      const ids = new Set(estado.painel.plano.ajustesCaixa.map((a) => a.id));
      estado.painel.plano.ajustesCaixa = [...lista.filter((a) => !ids.has(a.id)), ...estado.painel.plano.ajustesCaixa];
    });
    void carregarConfigProjecao().then((config) => {
      // Mescla com o padrão: campos e filiais-padrão novos entram sem desfazer as escolhas salvas.
      if (config) estado.projecoes.config = mesclarConfigSalva(config);
    });
    void carregarAjustes().then((ajustes) => {
      estado.painel.ajustes = { ...ajustes, ...estado.painel.ajustes };
    });
    void carregarAnalises().then((salvas) => {
      for (const r of salvas) estado.analises.set(chaveDe(r), r);
      if (salvas.length) {
        estado.selecionada = chaveDe(salvas[0]!);
        status.textContent = `${salvas.length} análise(s) restaurada(s) deste computador.`;
        desenhar();
      }
    });
  }
}
