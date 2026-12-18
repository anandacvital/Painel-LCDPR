/**
 * MÓDULO "PROJEÇÕES": simulação de caixa e de IRPF juntando o LCDPR (realizado) com os
 * títulos em aberto do Protheus (contas a pagar e a receber).
 *
 * É um painel À PARTE (pedido da Ananda, 07/12/2026): serve para simular o Livro Caixa e
 * NUNCA altera o Validador, o Painel do Livro Caixa, os relatórios oficiais nem a DIRPF.
 *
 * Fluxo da tela:
 * 1. a pessoa escolhe as planilhas do Protheus (.xlsx), lidas num Web Worker, só no navegador;
 * 2. liga cada prefixo de filial aos produtores dos LCDPR carregados (com % no condomínio);
 * 3. vê o caixa mês a mês, o IRPF projetado por CPF e os títulos em atraso.
 * Os cálculos estão em domain/projecao.ts; os blocos que também vão para o PDF, em report/projecao.ts.
 */
import { ligarSeletorOrientacao, seletorOrientacao } from '../../report/impressao';
import { formatarReais, type Centavos } from '../../domain/dinheiro';
import { formatarCpfCnpj } from '../../domain/documentos';
import { AVISO_ESTIMATIVA } from '../../domain/irpf';
import { melhorImposto } from '../../domain/planejamento';
import {
  chaveEscolhaNatureza,
  classeNatureza,
  distribuirTitulos,
  chaveTitulo,
  fimDoLcdpr,
  irpfProjetado,
  ultimoLancamento,
  type IrpfProjetado,
  mesExtenso,
  parcelaConta,
  possiveisBaixas,
  projetarCaixa,
  sugerirVinculos,
  type ClasseNatureza,
  type ConfigProjecao,
  type ParcelaTitulo,
} from '../../domain/projecao';
import type { ArquivoLcdpr, ResultadoAnalise } from '../../parser/modelo';
import type { CadastroNaturezas } from '../../protheus/naturezas';
import { aplicarCadastro, type ExportacaoProtheus, type LadoTitulo, type TituloProtheus } from '../../protheus/titulos';
import { sugerirNatureza } from '../../domain/deparaNaturezas';
import { gerarCsv } from '../../report/csv';
import { AVISO_PROJECAO, blocoIrpfProjetado, desenharGraficoProjecao, imprimirProjecao, tabelaMensalProjecao } from '../../report/projecao';
import { imprimirPlanejamentoProjecao, imprimirSelecionados, type DadosPlanejamentoProjecao } from '../../report/planejamentoProjecao';
import { lerPlanilhaProtheus } from '../../workers/clienteProtheus';
import { liberarGraficos } from '../graficos/echarts';
import { baixarArquivo, esc, numeroBR } from '../html';
import { iconeAlerta, iconeImpressora, iconeInfo } from '../icones';
import { cartaoKpi } from '../painel/componentes';
import type { EstadoPlano } from '../painel/planejamento';
import { blocoAjustesCaixa, ligarAjustesCaixa } from '../ajustesCaixa';

const TODOS = 'todos';

export interface EstadoProjecoes {
  pagar: ExportacaoProtheus | null;
  receber: ExportacaoProtheus | null;
  /** Cadastro de naturezas do Protheus (opcional): dá descrição e grupo aos códigos. Só na memória. */
  naturezas: CadastroNaturezas | null;
  config: ConfigProjecao;
  produtor: string;
  ano: number | null;
  /** A pessoa escolheu o ano? Se não, segue o ano mais recente carregado. */
  anoManual: boolean;
  /** Data de referência "AAAA-MM-DD": vencido antes dela = atrasado. Padrão: hoje. */
  hoje: string;
  mensagem: string;
  /** Lista de títulos aberta pelo clique num card (null = fechada). */
  lista: 'pagar' | 'receber' | null;
  /** Títulos a pagar marcados para simular o pagamento antecipado (chaveTitulo). Só nesta sessão. */
  antecipar: Set<string>;
  /** Quadros recolhíveis abertos/fechados pela pessoa (ficam assim ao redesenhar). */
  blocos: Record<string, boolean>;
  /** Avisado quando a configuração muda (o app grava SÓ com "Manter" ligado). */
  aoMudarConfig?: (c: ConfigProjecao) => void;
}

/** Data de hoje no fuso do computador ("AAAA-MM-DD"). */
export function hojeLocal(agora = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}`;
}

export function novoEstadoProjecoes(config: ConfigProjecao): EstadoProjecoes {
  return { pagar: null, receber: null, naturezas: null, config, produtor: TODOS, ano: null, anoManual: false, hoje: hojeLocal(), mensagem: '', lista: null, antecipar: new Set(), blocos: {} };
}

const ROTULO_LADO: Record<LadoTitulo, string> = { pagar: 'Contas a pagar', receber: 'Contas a receber' };

/** Recebe planilhas de fora do módulo (ex.: arrastadas na área dos TXT). */
export async function importarPlanilhas(estado: EstadoProjecoes, arquivos: readonly File[], produtores: readonly { cpf: string; nome: string }[]): Promise<void> {
  const msgs: string[] = [];
  for (const arq of arquivos) {
    try {
      const planilha = await lerPlanilhaProtheus(arq);
      if (planilha.tipo === 'naturezas') {
        estado.naturezas = planilha.cadastro;
        // Completa os títulos já carregados (a ordem de envio dos arquivos não importa).
        for (const lado of ['pagar', 'receber'] as const) {
          const e = estado[lado];
          if (e) estado[lado] = { ...e, titulos: aplicarCadastro(e.titulos, estado.naturezas) };
        }
        msgs.push(`${arq.name}: cadastro de naturezas, ${numeroBR(Object.keys(planilha.cadastro.itens).length)} naturezas.`);
        continue;
      }
      const exp = { ...planilha.exportacao, titulos: aplicarCadastro(planilha.exportacao.titulos, estado.naturezas) };
      estado[exp.lado] = exp;
      msgs.push(`${arq.name}: ${ROTULO_LADO[exp.lado].toLowerCase()}, ${numeroBR(exp.titulos.length)} títulos.${exp.avisos.length ? ` ${exp.avisos.slice(0, 3).join(' ')}` : ''}`);
    } catch (e) {
      msgs.push(`${arq.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // Primeira vez: sugere o vínculo pelo nome da filial (a pessoa confere na tela).
  if (Object.keys(estado.config.vinculos).length === 0 && produtores.length) {
    const sugestao = sugerirVinculos(titulosDe(estado), produtores);
    if (Object.keys(sugestao).length) {
      estado.config.vinculos = sugestao;
      msgs.push('Vínculo de filiais sugerido pelo nome: confira na tabela abaixo.');
      estado.aoMudarConfig?.(estado.config);
    }
  }
  estado.mensagem = msgs.join(' ');
}

const titulosDe = (e: EstadoProjecoes): TituloProtheus[] => [...(e.pagar?.titulos ?? []), ...(e.receber?.titulos ?? [])];

/** Desenha o módulo inteiro. */
/**
 * @param plano estado da aba Planejamento IRPF do Painel: o prejuízo inicial e os ajustes do Livro Caixa
 *   após análise valem aqui também (digitados num lugar, valem no outro).
 */
export function montarProjecoes(raiz: HTMLElement, analises: readonly ResultadoAnalise[], estado: EstadoProjecoes, plano: Pick<EstadoPlano, 'prejuizoInicial' | 'ajustesCaixa' | 'aoMudarAjustesCaixa' | 'cenariosGuardados'>): void {
  liberarGraficos(raiz);
  const prejuizoInicial = plano.prejuizoInicial;
  const redesenhar = (): void => montarProjecoes(raiz, analises, estado, plano);
  const mudouConfig = (): void => {
    estado.aoMudarConfig?.(estado.config);
    redesenhar();
  };
  const cfg = estado.config;

  // Produtores dos LCDPR carregados (o CPF vem do 0000: nunca é digitado nem fica no código).
  const produtores = new Map<string, string>();
  for (const r of analises) {
    const ab = r.arquivo.abertura;
    if (ab?.cpf) produtores.set(ab.cpf, ab.nome || r.arquivo.nomeArquivo);
  }
  const listaProdutores = [...produtores.entries()].map(([cpf, nome]) => ({ cpf, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  if (estado.produtor !== TODOS && !produtores.has(estado.produtor)) estado.produtor = TODOS;
  const anos = [...new Set(analises.map((r) => r.arquivo.anoBase).filter((a): a is number => a !== null))].sort((a, b) => b - a);
  if (estado.ano === null || !anos.includes(estado.ano) || !estado.anoManual) estado.ano = anos[0] ?? Number(estado.hoje.slice(0, 4));
  const ano = estado.ano;

  const titulos = titulosDe(estado);
  const blocoImportar = `
    <section class="card">
      <h2>Projeções com o Protheus <span class="selo">simulação</span></h2>
      <p class="ajuda">${esc(AVISO_PROJECAO)}</p>
      <label class="area-arquivo area-protheus" data-area-protheus>
        <strong>Arraste aqui as planilhas de contas a pagar e a receber do Protheus (.xlsx)</strong>
        <p>ou clique para escolher. Exporte só os títulos em aberto (saldo maior que zero), sem data inicial. Aceita a exportação do BI e a "Listagem do Browse" feita direto no Protheus; junto, pode vir o cadastro de naturezas.</p>
        <input type="file" accept=".xlsx" multiple hidden data-entrada-protheus />
      </label>
      ${estado.mensagem ? `<p class="status" role="status">${esc(estado.mensagem)}</p>` : ''}
      <ul class="lista-planilhas">
        ${(['pagar', 'receber'] as const).map((lado) => {
          const exp = estado[lado];
          return `<li><strong>${ROTULO_LADO[lado]}:</strong> ${exp ? `${numeroBR(exp.titulos.length)} títulos${exp.filtros ? ` <small>(filtro da exportação: ${esc(exp.filtros.replace(/\n/g, '; '))})</small>` : ''} <button type="button" class="botao-link" data-tirar-planilha="${lado}">tirar</button>` : '<span class="ajuda">não carregada</span>'}</li>`;
        }).join('')}
        <li><strong>Cadastro de naturezas:</strong> ${estado.naturezas ? `${numeroBR(Object.keys(estado.naturezas.itens).length)} naturezas <button type="button" class="botao-link" data-tirar-planilha="naturezas">tirar</button>` : '<span class="ajuda">não carregado (opcional: dá a descrição dos códigos)</span>'}</li>
      </ul>
    </section>`;

  if (titulos.length === 0) {
    raiz.innerHTML = blocoImportar;
    ligarImportacao(raiz, estado, listaProdutores, redesenhar);
    return;
  }

  // ---- Cálculos -----------------------------------------------------------------------
  const cpfsSel = estado.produtor === TODOS ? listaProdutores.map((p) => p.cpf) : [estado.produtor];
  const arquivosPorCpf = new Map<string, ArquivoLcdpr[]>();
  for (const r of analises) {
    const cpf = r.arquivo.abertura?.cpf;
    if (!cpf) continue;
    arquivosPorCpf.set(cpf, [...(arquivosPorCpf.get(cpf) ?? []), r.arquivo]);
  }
  const arquivosSel = cpfsSel.flatMap((c) => arquivosPorCpf.get(c) ?? []).filter((a) => a.anoBase === ano || a.anoBase === ano + 1);
  const fim = fimDoLcdpr(arquivosSel.filter((a) => a.anoBase === ano));
  const ultimoLanc = ultimoLancamento(arquivosSel.filter((a) => a.anoBase === ano));
  // Antecipação simulada: os títulos marcados vão para dezembro do ano planejado.
  const mesAntecipacao = `${ano}-12`;
  const podeAntecipar = mesAntecipacao >= estado.hoje.slice(0, 7);
  const dist = distribuirTitulos(titulos, cfg, estado.hoje, podeAntecipar ? { antecipar: estado.antecipar, mesAntecipacao } : {});
  const distBase = estado.antecipar.size && podeAntecipar ? distribuirTitulos(titulos, cfg, estado.hoje) : dist;
  const sel = new Set(cpfsSel);
  const parcelasSel = dist.parcelas.filter((p) => sel.has(p.cpf));
  const caixa = projetarCaixa(arquivosSel, { ...dist, parcelas: parcelasSel }, cfg, ano);
  const cpfsIrpf = cpfsSel.filter((c) => parcelasSel.some((p) => p.cpf === c) || (arquivosPorCpf.get(c) ?? []).some((a) => a.anoBase === ano));
  const irpfDe = (d: typeof dist) =>
    cpfsIrpf.map((c) => irpfProjetado(arquivosPorCpf.get(c) ?? [], d.parcelas.filter((p) => p.cpf === c), cfg, ano, c, produtores.get(c) ?? c, prejuizoInicial[c] ?? 0, plano.ajustesCaixa));
  const irpfs = irpfDe(dist);
  const irpfsBase = distBase === dist ? irpfs : irpfDe(distBase);
  const baixas = possiveisBaixas(parcelasSel, arquivosPorCpf);
  const avisos = [...caixa.avisos];
  const finsPorCpf = new Set(cpfsSel.map((c) => fimDoLcdpr((arquivosPorCpf.get(c) ?? []).filter((a) => a.anoBase === ano))).filter(Boolean));
  if (finsPorCpf.size > 1) avisos.push('Os LCDPR dos produtores escolhidos terminam em meses diferentes: no produtor com arquivo mais curto, os meses entre o fim do arquivo e a data dos títulos ficam sem dados.');
  if (estado.antecipar.size && podeAntecipar) avisos.push(`Simulação de antecipação ligada: ${estado.antecipar.size} título(s) a pagar movidos para ${mesExtenso(mesAntecipacao)}. Veja e desmarque na lista "A pagar".`);
  if (!listaProdutores.length) avisos.push('Carregue os LCDPR (área dos TXT, acima) para ligar as filiais aos produtores: sem isso nenhum título entra na projeção.');

  const contam = parcelasSel.filter((p) => parcelaConta(p, cfg));
  const somar = (lista: readonly ParcelaTitulo[], f: (p: ParcelaTitulo) => boolean): Centavos => lista.filter(f).reduce((s, p) => s + p.valor, 0);
  const atrasRec = somar(parcelasSel, (p) => p.atrasado && p.titulo.lado === 'receber' && (!p.filialFora || cfg.incluirFiliaisFora));
  const atrasPag = somar(parcelasSel, (p) => p.atrasado && p.titulo.lado === 'pagar' && (!p.filialFora || cfg.incluirFiliaisFora));
  const ultimoMes = contam.map((p) => p.mes).sort().at(-1);
  const ultimoAno = [...caixa.meses].reverse().find((m) => m.mes === `${ano}-12`);
  const rotuloProdutor = estado.produtor === TODOS ? `Todos os produtores (${cpfsSel.length})` : `${produtores.get(estado.produtor) ?? ''} · ${formatarCpfCnpj(estado.produtor)}`;

  raiz.innerHTML = `
    ${blocoImportar}
    ${blocoVinculos(titulos, listaProdutores, cfg, Object.keys(cfg.vinculos).length === 0)}
    <section class="card barra-painel" aria-label="O que a projeção está mostrando">
      <label>Produtor<select data-proj="produtor">
        <option value="${TODOS}">Todos os produtores (${listaProdutores.length})</option>
        ${listaProdutores.map((p) => `<option value="${esc(p.cpf)}" ${p.cpf === estado.produtor ? 'selected' : ''}>${esc(p.nome)} · ${esc(formatarCpfCnpj(p.cpf))}</option>`).join('')}
      </select></label>
      <label>Ano-calendário<select data-proj="ano">${(anos.length ? anos : [ano]).map((a) => `<option value="${a}" ${a === ano ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
      <label>Títulos em aberto em<input type="date" data-proj="hoje" value="${esc(estado.hoje)}" /></label>
      <label class="interruptor"><input type="checkbox" data-chave="incluirAtrasados" ${cfg.incluirAtrasados ? 'checked' : ''} /><span>Incluir atrasados</span></label>
      <label class="interruptor"><input type="checkbox" data-chave="incluirProvisoes" ${cfg.incluirProvisoes ? 'checked' : ''} /><span>Incluir provisões (PR)</span></label>
      <label class="interruptor"><input type="checkbox" data-chave="incluirFiliaisFora" ${cfg.incluirFiliaisFora ? 'checked' : ''} /><span>Simular filiais fora do livro caixa</span></label>
      ${seletorOrientacao({ cuidados: true })}
      <button type="button" class="botao botao-imprimir" data-imprimir-projecao>${iconeImpressora}Imprimir projeção</button>
      <button type="button" class="botao botao-imprimir" data-imprimir-planejamento>${iconeImpressora}Imprimir planejamento IRPF</button>
      <button type="button" class="botao-sec" data-csv-projecao>Baixar títulos (CSV)</button>
    </section>
    ${avisos.length ? `<section class="avisos-consolidacao" role="note">${iconeAlerta}<ul>${avisos.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></section>` : ''}
    <div class="grade-kpi-painel">
      ${cartaoKpi({ rotulo: 'Realizado (LCDPR)', valor: null, formatado: ultimoLanc ? `até ${ultimoLanc.split('-').reverse().join('/')}` : 'sem LCDPR', texto: `último lançamento do arquivo${fim ? ` (arquivo até ${mesExtenso(fim)})` : ''}. Títulos em aberto a partir de ${mesExtenso(dist.inicioProjecao)}` })}
      ${botaoCard('receber', estado.lista, cartaoKpi({ rotulo: 'A receber (receita rural)', valor: somar(contam, (p) => p.classe === 'receita'), tom: 'agro', texto: `${numeroBR(contam.filter((p) => p.titulo.lado === 'receber').length)} parcelas em aberto, até ${ultimoMes ? mesExtenso(ultimoMes) : '—'}. Clique para ver os títulos` }))}
      ${botaoCard('pagar', estado.lista, cartaoKpi({ rotulo: 'A pagar (despesa rural)', valor: somar(contam, (p) => p.classe === 'despesa'), tom: 'despesa', texto: `fora do resultado: ${formatarReais(somar(contam, (p) => p.classe === 'fora-saida'))}. Clique para ver e simular antecipação` }))}
      ${botaoCard('atraso', estado.lista, cartaoKpi({ rotulo: 'Em atraso', valor: atrasRec - atrasPag, tom: atrasRec >= atrasPag ? 'positivo' : 'negativo', texto: `a receber ${formatarReais(atrasRec)} · a pagar ${formatarReais(atrasPag)}${cfg.incluirAtrasados ? '' : ' (fora da soma)'}. Clique para ver` }))}
      ${cartaoKpi({ rotulo: `Caixa da atividade em dez/${ano}`, valor: ultimoAno?.saldoAtividade ?? null, tom: (ultimoAno?.saldoAtividade ?? 0) < 0 ? 'negativo' : 'positivo', texto: 'acumulado desde 1º de janeiro, a partir de zero' })}
    </div>
    ${estado.lista ? blocoListaTitulos(estado.lista, parcelasSel, cfg, estado.antecipar, podeAntecipar ? mesAntecipacao : null, irpfsBase, irpfs, ano) : ''}
    ${/* Pedido da Ananda (07/12/2026): o caixa mês a mês deixava a tela extensa demais. Fica num bloco
       FECHADO (abre se precisar) e saiu do relatório impresso. */ ''}
    <details class="card grafico-card" data-bloco="caixa-mensal">
      <summary><strong>Caixa mês a mês (gráfico e tabela)</strong> <span class="ajuda">clique para abrir</span></summary>
      <p class="ajuda">Barras cheias = LCDPR (realizado); barras claras = títulos do Protheus (projetado). Linhas: caixa acumulado da atividade rural e caixa total (com empréstimos e aplicações).</p>
      <div class="grafico" id="g-projecao" data-grafico style="height:340px" role="img" aria-label="Caixa mês a mês"></div>
      ${tabelaMensalProjecao(caixa.meses)}
    </details>
    ${blocoAjustesCaixa(
      plano,
      listaProdutores.filter((p) => cpfsSel.includes(p.cpf)),
      ano,
      irpfs.map((p) => ({
        cpf: p.cpf,
        nome: p.nome,
        antes: { receitaBruta: p.realizado.receitas + p.previsto.receitas, despesas: p.realizado.despesas + p.previsto.despesas },
        depois: { receitaBruta: p.entrada.receitaBruta, despesas: p.entrada.despesas },
        limitado: p.ajustes.limitado,
      })),
      'LCDPR + Protheus',
    )}
    <section class="card">
      <h2>IRPF da atividade rural projetado para ${ano}</h2>
      <p class="nota-ano-civil">${iconeInfo}${esc(AVISO_ESTIMATIVA)} O prejuízo de anos anteriores é o mesmo informado na aba Planejamento IRPF do Painel. IRPF é por CPF (Lei nº 8.023/1990, art. 13): no condomínio cada um tributa a sua parte.</p>
      ${irpfs.length ? irpfs.map(blocoIrpfProjetado).join('') : '<p>Nenhum produtor com LCDPR ou títulos no ano.</p>'}
    </section>
    ${blocoAtrasados(parcelasSel, baixas, cfg)}
    ${blocoReceitasSuspeitas(parcelasSel, cfg)}
    ${blocoNaturezas(titulos, cfg, !!estado.naturezas)}
    ${blocoForaDaProjecao(dist, produtores)}
  `;

  // O gráfico só é desenhado com o bloco aberto (fechado, ele não tem tamanho).
  const blocoCaixa = raiz.querySelector<HTMLDetailsElement>('details[data-bloco="caixa-mensal"]')!;
  const desenharCaixa = (): void => {
    if (blocoCaixa.open) desenharGraficoProjecao(raiz.querySelector<HTMLElement>('#g-projecao')!, caixa.meses);
  };
  blocoCaixa.addEventListener('toggle', desenharCaixa);
  ligarImportacao(raiz, estado, listaProdutores, redesenhar);
  ligarAjustesCaixa(raiz, plano, ano, redesenhar);

  // ---- Eventos -----------------------------------------------------------------------
  raiz.querySelectorAll<HTMLButtonElement>('[data-card-lista]').forEach((b) => {
    b.addEventListener('click', () => {
      const alvo = b.dataset.cardLista as 'pagar' | 'receber' | 'atraso';
      if (alvo === 'atraso') {
        estado.blocos.atrasados = true;
        redesenhar();
        raiz.querySelector('[data-bloco="atrasados"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      estado.lista = estado.lista === alvo ? null : alvo;
      redesenhar();
      raiz.querySelector('#lista-titulos')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
  raiz.querySelector<HTMLButtonElement>('[data-fechar-lista]')?.addEventListener('click', () => {
    estado.lista = null;
    redesenhar();
  });
  raiz.querySelectorAll<HTMLInputElement>('[data-antecipar]').forEach((c) => {
    c.addEventListener('change', () => {
      const chave = c.dataset.antecipar!;
      if (c.checked) estado.antecipar.add(chave);
      else estado.antecipar.delete(chave);
      redesenhar();
      raiz.querySelector('#lista-titulos')?.scrollIntoView({ block: 'start' });
    });
  });
  raiz.querySelector<HTMLButtonElement>('[data-antecipar-jan-fev]')?.addEventListener('click', () => {
    for (const p of parcelasSel) {
      if (p.classe === 'despesa' && parcelaConta(p, cfg) && p.titulo.vencimento >= `${ano + 1}-01` && p.titulo.vencimento < `${ano + 1}-03`) estado.antecipar.add(chaveTitulo(p.titulo));
    }
    redesenhar();
    raiz.querySelector('#lista-titulos')?.scrollIntoView({ block: 'start' });
  });
  raiz.querySelector<HTMLButtonElement>('[data-antecipar-limpar]')?.addEventListener('click', () => {
    estado.antecipar.clear();
    redesenhar();
    raiz.querySelector('#lista-titulos')?.scrollIntoView({ block: 'start' });
  });
  // Quadros recolhíveis: respeita o que a pessoa abriu ou fechou (senão fechariam a cada mudança).
  raiz.querySelectorAll<HTMLDetailsElement>('details[data-bloco]').forEach((d) => {
    const salvo = estado.blocos[d.dataset.bloco!];
    if (salvo !== undefined) d.open = salvo;
    d.addEventListener('toggle', () => {
      estado.blocos[d.dataset.bloco!] = d.open;
    });
  });
  desenharCaixa();
  raiz.querySelectorAll<HTMLSelectElement | HTMLInputElement>('[data-proj]').forEach((s) => {
    s.addEventListener('change', () => {
      if (s.dataset.proj === 'produtor') estado.produtor = s.value;
      if (s.dataset.proj === 'ano') {
        estado.ano = Number(s.value);
        estado.anoManual = true;
      }
      if (s.dataset.proj === 'hoje' && /^\d{4}-\d{2}-\d{2}$/.test(s.value)) estado.hoje = s.value;
      redesenhar();
    });
  });
  raiz.querySelectorAll<HTMLInputElement>('[data-chave]').forEach((c) => {
    c.addEventListener('change', () => {
      const k = c.dataset.chave as 'incluirAtrasados' | 'incluirProvisoes' | 'incluirFiliaisFora';
      cfg[k] = c.checked;
      mudouConfig();
    });
  });
  raiz.querySelectorAll<HTMLInputElement>('[data-vinculo]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const [prefixo, cpf] = inp.dataset.vinculo!.split('|') as [string, string];
      const pctCentesimos = Math.round(Math.min(100, Math.max(0, Number(inp.value.replace(',', '.')) || 0)) * 100);
      const lista = (cfg.vinculos[prefixo] ?? []).filter((v) => v.cpf !== cpf);
      if (pctCentesimos > 0) lista.push({ cpf, percentual: pctCentesimos });
      lista.sort((a, b) => a.cpf.localeCompare(b.cpf));
      if (lista.length) cfg.vinculos[prefixo] = lista;
      else delete cfg.vinculos[prefixo];
      mudouConfig();
    });
  });
  raiz.querySelector<HTMLInputElement>('[data-filiais-fora]')?.addEventListener('change', (e) => {
    cfg.filiaisFora = [...new Set((e.currentTarget as HTMLInputElement).value.split(/[\s,;]+/).map((x) => x.trim()).filter((x) => /^\d{2,6}$/.test(x)))];
    mudouConfig();
  });
  raiz.querySelectorAll<HTMLSelectElement>('[data-natureza]').forEach((s) => {
    s.addEventListener('change', () => {
      const chave = s.dataset.natureza!;
      const escolha = s.value as ClasseNatureza;
      // Escolher de novo a sugestão do painel em natureza NÃO duvidosa = voltar ao padrão.
      // Nas duvidosas a escolha fica guardada mesmo igual à sugestão: é a confirmação da pessoa.
      if (escolha === s.dataset.sugestao && s.dataset.duvidosa !== 'sim') delete cfg.naturezas[chave];
      else cfg.naturezas[chave] = escolha;
      mudouConfig();
    });
  });
  raiz.querySelectorAll<HTMLButtonElement>('[data-cliente-fora]').forEach((b) => {
    b.addEventListener('click', () => {
      const cliente = b.dataset.clienteFora!;
      cfg.clientesFora = cfg.clientesFora.includes(cliente) ? cfg.clientesFora.filter((c) => c !== cliente) : [...cfg.clientesFora, cliente];
      mudouConfig();
    });
  });
  raiz.querySelector<HTMLButtonElement>('[data-csv-projecao]')?.addEventListener('click', () => {
    baixarArquivo(`projecao-titulos-${ano}.csv`, csvParcelas(parcelasSel, cfg, produtores));
  });
  // Relatório de planejamento do IRPF: sem antecipar, com os selecionados e com todo o jan–fev antecipado.
  const dadosPlanejamento = (): DadosPlanejamentoProjecao => {
    const janFev = (p: ParcelaTitulo): boolean =>
      p.classe === 'despesa' && p.titulo.lado === 'pagar' && parcelaConta(p, cfg) && p.titulo.vencimento >= `${ano + 1}-01` && p.titulo.vencimento < `${ano + 1}-03`;
    const chavesJanFev = new Set(distBase.parcelas.filter((p) => sel.has(p.cpf) && janFev(p)).map((p) => chaveTitulo(p.titulo)));
    const distPot = podeAntecipar && chavesJanFev.size ? distribuirTitulos(titulos, cfg, estado.hoje, { antecipar: chavesJanFev, mesAntecipacao }) : distBase;
    return {
      rotuloProdutor,
      ano,
      hoje: estado.hoje,
      premissas: premissas(cfg),
      base: irpfsBase,
      comSelecionados: irpfs,
      potencialJanFev: distPot === distBase ? irpfsBase : irpfDe(distPot),
      selecionados: parcelasSel.filter((p) => p.antecipado && parcelaConta(p, cfg)),
      candidatos: parcelasSel.filter((p) => !p.antecipado && janFev(p)),
      atrasadoReceber: atrasRec,
      atrasadoPagar: atrasPag,
      possiveisBaixas: baixas.length,
      receitasSuspeitas: parcelasSel.filter((p) => p.titulo.lado === 'receber' && p.alertaReceita && parcelaConta(p, cfg)).length,
      nomes: produtores,
    };
  };
  ligarSeletorOrientacao(raiz);
  raiz.querySelector<HTMLButtonElement>('[data-imprimir-planejamento]')?.addEventListener('click', () => imprimirPlanejamentoProjecao(dadosPlanejamento()));
  raiz.querySelector<HTMLButtonElement>('[data-imprimir-selecionados]')?.addEventListener('click', () => imprimirSelecionados(dadosPlanejamento()));
  raiz.querySelector<HTMLButtonElement>('[data-imprimir-projecao]')?.addEventListener('click', () => {
    imprimirProjecao({
      rotuloProdutor,
      ano,
      hoje: estado.hoje,
      meses: caixa.meses,
      irpf: irpfs,
      avisos,
      premissas: premissas(cfg),
      resumoAtrasados: `A receber em atraso: ${formatarReais(atrasRec)}. A pagar em atraso: ${formatarReais(atrasPag)}. ${cfg.incluirAtrasados ? `Os atrasados entram na projeção em ${mesExtenso(dist.inicioProjecao)}.` : 'Os atrasados estão fora da soma.'} ${baixas.length ? `${baixas.length} título(s) atrasado(s) têm lançamento de mesmo valor no LCDPR perto do vencimento: conferir se já foram pagos ou recebidos sem baixa no Protheus.` : ''}`,
    });
  });
}

/** Premissas da simulação, para o relatório impresso. */
function premissas(cfg: ConfigProjecao): string[] {
  return [
    `Provisões (tipo PR): ${cfg.incluirProvisoes ? 'incluídas na soma' : 'mostradas à parte, fora da soma'}.`,
    `Títulos em atraso: ${cfg.incluirAtrasados ? 'incluídos no primeiro mês da projeção' : 'fora da soma'}.`,
    `Filiais fora do livro caixa (${cfg.filiaisFora.join(', ') || 'nenhuma'}): ${cfg.incluirFiliaisFora ? 'incluídas nesta simulação' : 'fora da simulação'}.`,
    'Empréstimos, financiamentos e aplicações: só no caixa total, fora do resultado e do IRPF. Adiantamentos (PA/RA) e créditos (NCC/NDF) não entram.',
    'Naturezas: receita/despesa rural ou fora do resultado conforme a tabela de naturezas (sugestão do painel ou escolha da pessoa). Recebimento sem natureza é tratado como receita rural, salvo clientes marcados como fora.',
  ];
}

function ligarImportacao(raiz: HTMLElement, estado: EstadoProjecoes, produtores: readonly { cpf: string; nome: string }[], redesenhar: () => void): void {
  const area = raiz.querySelector<HTMLLabelElement>('[data-area-protheus]');
  const entrada = raiz.querySelector<HTMLInputElement>('[data-entrada-protheus]');
  raiz.querySelectorAll<HTMLButtonElement>('[data-tirar-planilha]').forEach((b) => {
    b.addEventListener('click', () => {
      estado[b.dataset.tirarPlanilha as LadoTitulo | 'naturezas'] = null;
      estado.mensagem = '';
      redesenhar();
    });
  });
  if (!area || !entrada) return;
  const receber = async (lista: FileList | null): Promise<void> => {
    if (!lista?.length) return;
    estado.mensagem = 'Lendo as planilhas...';
    redesenhar();
    await importarPlanilhas(estado, Array.from(lista), produtores);
    redesenhar();
  };
  entrada.addEventListener('change', () => void receber(entrada.files));
  area.addEventListener('dragover', (e) => {
    e.preventDefault();
    area.classList.add('arrastando');
  });
  area.addEventListener('dragleave', () => area.classList.remove('arrastando'));
  area.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    area.classList.remove('arrastando');
    void receber(e.dataTransfer?.files ?? null);
  });
}

/** Envolve um card de KPI num botão que abre a lista de títulos daquele card. */
function botaoCard(alvo: 'pagar' | 'receber' | 'atraso', aberta: EstadoProjecoes['lista'], card: string): string {
  return `<button type="button" class="kpi-botao" data-card-lista="${alvo}" aria-pressed="${aberta === alvo}" title="Ver os títulos">${card}</button>`;
}

/**
 * Lista dos títulos em aberto de um card. No "A pagar", cada despesa rural que vence depois de dezembro
 * pode ser marcada para simular o pagamento antecipado (regime de caixa: paga até 31/12, é despesa do
 * ano; Lei nº 8.023/1990, art. 4º), com o efeito no IRPF estimado de cada CPF.
 */
function blocoListaTitulos(
  lado: 'pagar' | 'receber',
  parcelas: readonly ParcelaTitulo[],
  cfg: ConfigProjecao,
  antecipar: ReadonlySet<string>,
  mesAntecipacao: string | null,
  irpfsBase: readonly IrpfProjetado[],
  irpfs: readonly IrpfProjetado[],
  ano: number,
): string {
  const lista = parcelas
    .filter((p) => p.titulo.lado === lado && (!p.filialFora || cfg.incluirFiliaisFora) && (!p.provisao || cfg.incluirProvisoes || p.classe === 'despesa' || p.classe === 'receita'))
    .sort((a, b) => a.titulo.vencimento.localeCompare(b.titulo.vencimento) || b.valor - a.valor);
  const limite = 400;
  // Só despesa que conta no resultado (provisão fora da soma ou filial fora não mudam o IRPF).
  const podeMarcar = (p: ParcelaTitulo): boolean =>
    lado === 'pagar' && mesAntecipacao !== null && p.classe === 'despesa' && parcelaConta(p, cfg) && p.titulo.vencimento.slice(0, 7) > mesAntecipacao;
  const marcados = lista.filter((p) => p.antecipado);
  const totalMarcado = marcados.reduce((s, p) => s + p.valor, 0);
  const simulacao = lado === 'pagar' && mesAntecipacao ? `
    <div class="simulacao-antecipacao">
      <h4>Simular antecipação para ${esc(mesExtenso(mesAntecipacao))}</h4>
      <p class="ajuda">Marque as despesas rurais que vencem depois de dezembro e que poderiam ser pagas até 31/12/${ano}. Pagas no ano, viram despesa de ${ano} (regime de caixa, Lei nº 8.023/1990, art. 4º) e reduzem o resultado. Só faz sentido com motivo econômico real (desconto, preço, necessidade da safra): antecipar só para pagar menos imposto pode ser desconsiderado (CTN, art. 116, parágrafo único). Empréstimos e aplicações não reduzem o resultado.</p>
      <p><strong>${numeroBR(new Set(marcados.map((p) => chaveTitulo(p.titulo))).size)} título(s) marcado(s): ${formatarReais(totalMarcado)}</strong>
        <button type="button" class="botao-sec" data-antecipar-jan-fev>Marcar despesas de jan–fev/${ano + 1}</button>
        <button type="button" class="botao-sec" data-antecipar-limpar ${antecipar.size ? '' : 'disabled'}>Desmarcar tudo</button>
        <button type="button" class="botao-sec" data-imprimir-selecionados ${marcados.length ? '' : 'disabled'}>Imprimir selecionados</button></p>
      <div class="tabela-rolagem">
        <table class="tabela tabela-compacta">
          <thead><tr><th>Produtor</th><th class="num">Resultado ${ano}</th><th class="num">Imposto estimado sem antecipar</th><th class="num">Com a antecipação</th><th class="num">Economia estimada</th><th>Melhor opção</th></tr></thead>
          <tbody>
            ${irpfs.map((p, i) => {
              const base = irpfsBase[i] ?? p;
              const antes = melhorImposto(base.irpf);
              const depois = melhorImposto(p.irpf);
              return `<tr><td>${esc(p.nome)}</td><td class="num">${formatarReais(p.irpf.resultado)}</td><td class="num">${formatarReais(antes)}</td><td class="num">${formatarReais(depois)}</td><td class="num ${antes - depois > 0 ? 'agro' : ''}">${formatarReais(antes - depois)}</td><td>${p.irpf.maisVantajosa === 'presumido' ? '20% da receita' : 'resultado real'}</td></tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${irpfs.some((p) => p.irpf.maisVantajosa === 'presumido') ? '<p class="ajuda">Quando os 20% da receita são a melhor opção, antecipar despesa não reduz o imposto até o resultado real ficar abaixo do ponto de equilíbrio (veja no quadro do IRPF abaixo).</p>' : ''}
    </div>` : '';
  return `
    <section class="card" id="lista-titulos">
      <div class="lista-titulos-topo">
        <h2>${lado === 'pagar' ? 'Títulos a pagar em aberto' : 'Títulos a receber em aberto'}</h2>
        <button type="button" class="botao-sec" data-fechar-lista>Fechar lista</button>
      </div>
      ${simulacao}
      <div class="tabela-rolagem">
        <table class="tabela tabela-compacta">
          <thead><tr>${lado === 'pagar' && mesAntecipacao ? '<th>Antecipar</th>' : ''}<th>Vencimento</th><th>Filial</th><th>Título</th><th>${lado === 'pagar' ? 'Fornecedor' : 'Cliente'}</th><th>${lado === 'pagar' ? 'Natureza' : 'Histórico'}</th><th class="num">Valor (parte do CPF)</th><th>Situação</th></tr></thead>
          <tbody>
            ${lista.slice(0, limite).map((p) => {
              const chave = chaveTitulo(p.titulo);
              const situacao = [
                p.provisao ? 'provisão' : '',
                p.atrasado ? `atrasado ${p.diasAtraso} dias` : '',
                p.classe === 'fora-saida' || p.classe === 'fora-entrada' ? 'fora do resultado' : '',
                p.antecipado ? `antecipado para ${mesExtenso(p.mes)}` : '',
              ].filter(Boolean).join(' · ');
              return `<tr class="${p.antecipado ? 'linha-antecipada' : ''}">
                ${lado === 'pagar' && mesAntecipacao ? `<td>${podeMarcar(p) ? `<input type="checkbox" data-antecipar="${esc(chave)}" ${antecipar.has(chave) ? 'checked' : ''} aria-label="Antecipar título ${esc(p.titulo.titulo)}" />` : ''}</td>` : ''}
                <td>${esc(p.titulo.vencimento.split('-').reverse().join('/'))}</td>
                <td>${esc(p.titulo.filial)}</td>
                <td>${esc(p.titulo.titulo)}${p.titulo.parcela ? `/${esc(p.titulo.parcela)}` : ''}</td>
                <td>${esc(p.titulo.participante)}</td>
                <td>${esc(lado === 'pagar' ? p.titulo.natureza?.descricao ?? '' : p.titulo.historico)}</td>
                <td class="num ${lado === 'pagar' ? 'negativo' : 'agro'}">${formatarReais(p.valor)}${p.percentual < 10000 ? ` <small>(${p.percentual / 100}%)</small>` : ''}</td>
                <td>${esc(situacao)}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${lista.length > limite ? `<p class="ajuda">Mostrando ${limite} de ${numeroBR(lista.length)} parcelas, por ordem de vencimento. A lista completa está no CSV.</p>` : ''}
    </section>`;
}

/** Tabela prefixo de filial × produtor, com o percentual de cada um (condomínio). */
function blocoVinculos(titulos: readonly TituloProtheus[], produtores: readonly { cpf: string; nome: string }[], cfg: ConfigProjecao, aberto: boolean): string {
  const prefixos = new Map<string, { filiais: Set<string>; quantidade: number }>();
  for (const t of titulos) {
    const p = prefixos.get(t.prefixo) ?? { filiais: new Set<string>(), quantidade: 0 };
    p.filiais.add(`${t.filial} - ${t.nomeFilial}`);
    p.quantidade++;
    prefixos.set(t.prefixo, p);
  }
  const vinculados = Object.keys(cfg.vinculos).length;
  const linhas = [...prefixos.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([prefixo, info]) => {
    const soma = (cfg.vinculos[prefixo] ?? []).reduce((s, v) => s + v.percentual, 0);
    const filiais = [...info.filiais].sort();
    return `
      <tr>
        <td><strong>${esc(prefixo)}</strong> <small>${numeroBR(info.quantidade)} títulos</small>
          <details class="filiais-prefixo"><summary>${filiais.length} filial(is)</summary><ul>${filiais.map((f) => `<li>${esc(f)}${cfg.filiaisFora.includes(f.slice(0, 4)) ? ' <em>(fora do livro caixa)</em>' : ''}</li>`).join('')}</ul></details>
        </td>
        ${produtores.map((p) => {
          const v = (cfg.vinculos[prefixo] ?? []).find((x) => x.cpf === p.cpf);
          return `<td class="num"><input type="number" min="0" max="100" step="0.01" inputmode="decimal" aria-label="% de ${esc(p.nome)} no prefixo ${esc(prefixo)}" data-vinculo="${esc(prefixo)}|${esc(p.cpf)}" value="${v ? (v.percentual / 100).toString() : ''}" placeholder="0" /></td>`;
        }).join('')}
        <td class="${soma > 10000 ? 'negativo' : ''}">${soma === 0 ? 'ignorado (empresa)' : `${(soma / 100).toLocaleString('pt-BR')}%${soma !== 10000 ? ' <strong>(confira: não soma 100%)</strong>' : ''}`}</td>
      </tr>`;
  }).join('');
  return `
    <details class="card config-projecao" data-bloco="vinculos" ${aberto ? 'open' : ''}>
      <summary><strong>Filiais do Protheus → produtores</strong> <span class="ajuda">${vinculados} prefixo(s) ligado(s). Configure uma vez; fica guardado neste navegador com "Manter" ligado.</span></summary>
      <p class="ajuda">Informe o % de cada produtor nos prefixos dele (100 para um só dono; 50 e 50 no condomínio). Prefixo sem % = empresa, fica fora. Cada condômino escritura só a sua parte (Lei nº 8.023/1990, art. 13).</p>
      ${produtores.length ? `
        <div class="tabela-rolagem">
          <table class="tabela tabela-compacta tabela-vinculos">
            <thead><tr><th>Prefixo da filial</th>${produtores.map((p) => `<th class="num">${esc(p.nome)}<br/><small>${esc(formatarCpfCnpj(p.cpf))}</small></th>`).join('')}<th>Situação</th></tr></thead>
            <tbody>${linhas}</tbody>
          </table>
        </div>` : '<p>Carregue os LCDPR dos produtores para fazer o vínculo.</p>'}
      <label class="campo-valor">Filiais fora do livro caixa (separadas por vírgula)
        <input type="text" data-filiais-fora value="${esc(cfg.filiaisFora.join(', '))}" />
      </label>
    </details>`;
}

function blocoAtrasados(parcelas: readonly ParcelaTitulo[], baixas: ReturnType<typeof possiveisBaixas>, cfg: ConfigProjecao): string {
  const atrasadas = parcelas.filter((p) => p.atrasado && (!p.filialFora || cfg.incluirFiliaisFora)).sort((a, b) => b.diasAtraso - a.diasAtraso || b.valor - a.valor);
  if (!atrasadas.length) return '';
  const suspeitas = new Set(baixas.map((b) => b.parcela));
  const limite = 150;
  return `
    <details class="card" data-bloco="atrasados">
      <summary><strong>Títulos em atraso</strong> <span class="ajuda">${numeroBR(atrasadas.length)} parcela(s)${baixas.length ? ` · ${baixas.length} com possível baixa pendente` : ''}</span></summary>
      ${baixas.length ? `<p class="plano-alerta">${iconeAlerta}${baixas.length} título(s) em atraso têm, no LCDPR do mesmo produtor, um lançamento de mesmo valor até 45 dias do vencimento. Pode ser pagamento ou recebimento sem baixa no Protheus: se for, ele conta em dobro na projeção.</p>` : ''}
      <div class="tabela-rolagem">
        <table class="tabela tabela-compacta">
          <thead><tr><th>Lado</th><th>Filial</th><th>Título</th><th>Participante</th><th>Vencimento</th><th class="num">Dias</th><th class="num">Valor (parte do CPF)</th><th></th></tr></thead>
          <tbody>
            ${atrasadas.slice(0, limite).map((p) => `
              <tr>
                <td>${p.titulo.lado === 'receber' ? 'Receber' : 'Pagar'}${p.provisao ? ' (PR)' : ''}</td>
                <td>${esc(p.titulo.filial)}</td>
                <td>${esc(p.titulo.titulo)}${p.titulo.parcela ? `/${esc(p.titulo.parcela)}` : ''}</td>
                <td>${esc(p.titulo.participante)}</td>
                <td>${esc(p.titulo.vencimento.split('-').reverse().join('/'))}</td>
                <td class="num">${numeroBR(p.diasAtraso)}</td>
                <td class="num ${p.titulo.lado === 'receber' ? 'agro' : 'negativo'}">${formatarReais(p.valor)}${p.percentual < 10000 ? ` <small>(${p.percentual / 100}%)</small>` : ''}</td>
                <td>${suspeitas.has(p) ? '<span class="selo">possível baixa</span>' : ''}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
      ${atrasadas.length > limite ? `<p class="ajuda">Mostrando os ${limite} mais antigos. A lista completa está no CSV.</p>` : ''}
    </details>`;
}

/** Recebimentos cujo histórico sugere receita não rural; botão para tirar o cliente da receita. */
function blocoReceitasSuspeitas(parcelas: readonly ParcelaTitulo[], cfg: ConfigProjecao): string {
  const porCliente = new Map<string, { valor: Centavos; regras: Set<string> }>();
  for (const p of parcelas) {
    if (p.titulo.lado !== 'receber' || !p.alertaReceita) continue;
    const c = porCliente.get(p.titulo.participante) ?? { valor: 0, regras: new Set<string>() };
    c.valor += p.valor;
    c.regras.add(p.alertaReceita);
    porCliente.set(p.titulo.participante, c);
  }
  const ROTULO: Record<string, string> = { 'RECEITA-ARRENDAMENTO': 'arrendamento/aluguel', 'RECEITA-TERRA-NUA': 'venda de terra', 'RECEITA-IMOBILIZADO': 'venda de imobilizado' };
  if (!porCliente.size && !cfg.clientesFora.length) return '';
  return `
    <details class="card" data-bloco="receitas">
      <summary><strong>Recebimentos que podem não ser receita rural</strong> <span class="ajuda">${porCliente.size} cliente(s) com aviso · ${cfg.clientesFora.length} fora da receita</span></summary>
      <p class="ajuda">Além da natureza, o painel confere o histórico com as mesmas regras do Validador: arrendamento ou aluguel (IN SRF nº 83/2001, art. 4º, V), venda de terra nua (art. 9º, § 2º, ganho de capital) e venda de imobilizado (art. 5º, § 2º, III).</p>
      <ul class="lista-clientes">
        ${[...porCliente.entries()].map(([cliente, c]) => `
          <li><span>${esc(cliente)} · ${[...c.regras].map((r) => ROTULO[r] ?? r).join(', ')} · ${formatarReais(c.valor)}</span>
            <button type="button" class="botao-sec" data-cliente-fora="${esc(cliente)}">${cfg.clientesFora.includes(cliente) ? 'Voltar para a receita rural' : 'Tirar da receita rural'}</button></li>`).join('')}
        ${cfg.clientesFora.filter((c) => !porCliente.has(c)).map((cliente) => `
          <li><span>${esc(cliente)} · fora da receita rural</span>
            <button type="button" class="botao-sec" data-cliente-fora="${esc(cliente)}">Voltar para a receita rural</button></li>`).join('')}
      </ul>
    </details>`;
}

/**
 * De-para das naturezas (pagar e receber): resultado (receita/despesa rural) ou fora do resultado.
 * Mostra só as naturezas das filiais ligadas a produtores (a exportação traz todas as empresas).
 * As duvidosas vêm primeiro: é nelas que a pessoa precisa decidir.
 */
function blocoNaturezas(titulos: readonly TituloProtheus[], cfg: ConfigProjecao, temCadastro: boolean): string {
  const comVinculo = Object.keys(cfg.vinculos).length > 0;
  const porNatureza = new Map<string, { lado: LadoTitulo; n: NonNullable<TituloProtheus['natureza']>; quantidade: number; saldo: Centavos }>();
  let semDescricao = false;
  for (const t of titulos) {
    if (!t.natureza || t.situacao === 'compensacao') continue;
    if (comVinculo && !cfg.vinculos[t.prefixo]) continue;
    const chave = chaveEscolhaNatureza(t.lado, t.natureza);
    const n = porNatureza.get(chave) ?? { lado: t.lado, n: t.natureza, quantidade: 0, saldo: 0 };
    n.quantidade++;
    n.saldo += t.saldo;
    porNatureza.set(chave, n);
    if (!t.natureza.grupos && t.natureza.descricao === t.natureza.codigo) semDescricao = true;
  }
  if (!porNatureza.size) return '';
  const linhas = [...porNatureza.entries()].map(([chave, x]) => {
    const sugestao = sugerirNatureza(x.lado, x.n);
    const classe = classeNatureza(cfg, x.lado, x.n);
    return { chave, ...x, sugestao, classe, ajustada: chave in cfg.naturezas };
  });
  linhas.sort((a, b) => Number(b.sugestao.duvidosa && !b.ajustada) - Number(a.sugestao.duvidosa && !a.ajustada) || a.lado.localeCompare(b.lado) || b.saldo - a.saldo);
  const fora = linhas.filter((l) => l.classe === 'fora').length;
  const conferir = linhas.filter((l) => l.sugestao.duvidosa && !l.ajustada).length;
  const rotuloResultado = (lado: LadoTitulo): string => (lado === 'receber' ? 'Receita rural' : 'Despesa rural');
  return `
    <details class="card" data-bloco="naturezas" ${conferir ? 'open' : ''}>
      <summary><strong>Naturezas: receita/despesa rural ou fora do resultado</strong> <span class="ajuda">${linhas.length} naturezas · ${fora} fora do resultado${conferir ? ` · ${conferir} para conferir` : ''}</span></summary>
      <p class="ajuda">Receita e despesa rural entram no resultado e no IRPF. "Fora do resultado" (empréstimos, aplicações, retiradas, terra nua) só mexe no caixa total. O painel sugere pela descrição e pelo grupo da natureza; as marcadas com ⚠ dependem de um fato que o cadastro não mostra: decida e a escolha fica guardada. Investimentos na atividade (máquinas, benfeitorias) são despesa no pagamento (Lei nº 8.023/1990, art. 4º; IN SRF nº 83/2001, art. 8º).</p>
      ${semDescricao && !temCadastro ? `<p class="status" role="note">${iconeInfo}A exportação traz só o código da natureza. Carregue também o <strong>cadastro de naturezas</strong> do Protheus (.xlsx) na área acima para ver a descrição e a sugestão completa.</p>` : ''}
      <div class="tabela-rolagem">
        <table class="tabela tabela-compacta">
          <thead><tr><th>Lado</th><th>Natureza (Protheus)</th><th class="num">Títulos</th><th class="num">Saldo em aberto${comVinculo ? ' (filiais dos produtores)' : ''}</th><th>Gera LCDPR? (cadastro)</th><th>Tratamento</th><th>Por quê</th></tr></thead>
          <tbody>
            ${linhas.map((l) => {
              const lcdpr = l.n.geraLcdpr === true ? 'Sim' : l.n.geraLcdpr === false ? 'Não' : '—';
              const diverge = (l.n.geraLcdpr === true && l.classe === 'fora') || (l.n.geraLcdpr === false && l.classe === 'resultado');
              return `<tr${l.sugestao.duvidosa && !l.ajustada ? ' class="linha-alerta"' : ''}>
                <td>${l.lado === 'receber' ? 'Receber' : 'Pagar'}</td>
                <td>${esc(l.n.descricao)}${l.n.grupos ? `<br><small>${esc(l.n.grupos)}</small>` : ''}</td>
                <td class="num">${numeroBR(l.quantidade)}</td><td class="num">${formatarReais(l.saldo)}</td>
                <td>${lcdpr}${diverge ? ' <small>(difere do tratamento)</small>' : ''}</td>
                <td><select data-natureza="${esc(l.chave)}" data-sugestao="${l.sugestao.classe}" data-duvidosa="${l.sugestao.duvidosa ? 'sim' : 'nao'}" aria-label="Tratamento de ${esc(l.n.descricao)}">
                  <option value="resultado" ${l.classe === 'resultado' ? 'selected' : ''}>${rotuloResultado(l.lado)}</option>
                  <option value="fora" ${l.classe === 'fora' ? 'selected' : ''}>Fora do resultado</option>
                </select>${l.ajustada ? ' <small>(sua escolha)</small>' : ''}</td>
                <td><small>${l.sugestao.duvidosa && !l.ajustada ? '⚠ ' : ''}${esc(l.sugestao.motivo)}</small></td></tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </details>`;
}

function blocoForaDaProjecao(dist: ReturnType<typeof distribuirTitulos>, produtores: ReadonlyMap<string, string>): string {
  if (!dist.semVinculo.length && !dist.filiaisFora.length && !dist.compensacoes.length) return '';
  const sinal = (v: Centavos): string => `${v >= 0 ? 'a receber' : 'a pagar'} ${formatarReais(Math.abs(v))}`;
  return `
    <details class="card" data-bloco="fora">
      <summary><strong>O que ficou fora da projeção</strong></summary>
      ${dist.filiaisFora.length ? `<h4>Filiais fora do livro caixa</h4><ul>${dist.filiaisFora.map((f) => `<li>${esc(f.filial)} - ${esc(f.nome)}: ${numeroBR(f.quantidade)} títulos, saldo líquido ${sinal(f.saldo)}</li>`).join('')}</ul>` : ''}
      ${dist.semVinculo.length ? `<h4>Prefixos sem produtor (empresas)</h4><ul>${dist.semVinculo.map((s) => `<li>${esc(s.prefixo)} (ex.: ${esc(s.exemplo)}): ${numeroBR(s.quantidade)} títulos, saldo líquido ${sinal(s.saldo)}</li>`).join('')}</ul>` : ''}
      ${dist.compensacoes.length ? `<h4>Adiantamentos e créditos (PA, RA, NCC, NDF)</h4><p>${numeroBR(dist.compensacoes.length)} título(s), ${formatarReais(dist.compensacoes.reduce((s, t) => s + t.saldo, 0))}: o dinheiro já saiu ou entrou, ou será compensado com outro título. Não são pagamento futuro.</p>` : ''}
      ${produtores.size ? '' : '<p>Nenhum LCDPR carregado.</p>'}
    </details>`;
}

/** CSV com uma linha por parcela (título × CPF), para conferência no Excel. */
export function csvParcelas(parcelas: readonly ParcelaTitulo[], cfg: ConfigProjecao, produtores: ReadonlyMap<string, string>): string {
  const CLASSE: Record<ParcelaTitulo['classe'], string> = { receita: 'Receita rural', despesa: 'Despesa rural', 'fora-entrada': 'Entrada fora do resultado', 'fora-saida': 'Saída fora do resultado' };
  return gerarCsv(
    ['Produtor', 'CPF', 'Lado', 'Filial', 'Título', 'Parcela', 'Tipo', 'Participante', 'Natureza', 'Histórico', 'Vencimento', 'Mês na projeção', 'Dias de atraso', 'Tratamento', 'Provisão', 'Filial fora do livro', 'Entra na soma', '% do CPF', 'Saldo do título', 'Valor do CPF'],
    parcelas.map((p) => [
      produtores.get(p.cpf) ?? '',
      formatarCpfCnpj(p.cpf),
      p.titulo.lado === 'receber' ? 'Receber' : 'Pagar',
      p.titulo.filial,
      p.titulo.titulo,
      p.titulo.parcela,
      p.titulo.tipo,
      p.titulo.participante,
      p.titulo.natureza?.descricao ?? '',
      p.titulo.historico,
      p.titulo.vencimento.split('-').reverse().join('/'),
      p.mes,
      p.diasAtraso,
      CLASSE[p.classe],
      p.provisao ? 'Sim' : 'Não',
      p.filialFora ? 'Sim' : 'Não',
      parcelaConta(p, cfg) ? 'Sim' : 'Não',
      (p.percentual / 100).toLocaleString('pt-BR'),
      (p.titulo.saldo / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }),
      (p.valor / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }),
    ]),
  );
}
