/**
 * RELATÓRIO "PLANEJAMENTO DO IRPF" DAS PROJEÇÕES (LCDPR + Protheus), A4 retrato.
 *
 * Pedido da Ananda (07/12/2026): um relatório de planejamento do IRPF e outro com as projeções
 * selecionadas. Ficam no MESMO documento (mais prático de imprimir e arquivar): o planejamento por
 * CPF e, no fim, o anexo com os títulos marcados para antecipar. Também dá para imprimir só o anexo.
 *
 * É SIMULAÇÃO: nada daqui entra nos relatórios oficiais do Livro Caixa nem na ficha da DIRPF.
 * Os números vêm das mesmas funções da tela (`irpfProjetado`, `distribuirTitulos`).
 */
import { formatarReais, type Centavos } from '../domain/dinheiro';
import { formatarCpfCnpj } from '../domain/documentos';
import { AVISO_ESTIMATIVA, type ResultadoIrpf } from '../domain/irpf';
import { CUIDADOS, melhorImposto } from '../domain/planejamento';
import { mesExtenso, type IrpfProjetado, type ParcelaTitulo } from '../domain/projecao';
import { esc } from '../ui/html';
import { cabecalho, cuidadosNoRelatorio, imprimir, RODAPE, slug } from './impressao';
import { AVISO_PROJECAO } from './projecao';
import { linhaEquilibrio, linhasMemoria, quadroRealX20, type LinhaRealX20 } from './realX20';
import { tabelaAjustesRelatorio } from './ajustesCaixa';

export interface DadosPlanejamentoProjecao {
  rotuloProdutor: string;
  ano: number;
  /** Data dos títulos em aberto (AAAA-MM-DD). */
  hoje: string;
  premissas: readonly string[];
  /** IRPF por CPF sem nenhuma antecipação. */
  base: readonly IrpfProjetado[];
  /** IRPF por CPF com os títulos marcados na tela (igual a `base` se nada foi marcado). */
  comSelecionados: readonly IrpfProjetado[];
  /** IRPF por CPF se TODAS as despesas rurais de jan–fev do ano seguinte fossem pagas até 31/12. */
  potencialJanFev: readonly IrpfProjetado[];
  /** Parcelas marcadas para antecipar (já com o mês de dezembro). */
  selecionados: readonly ParcelaTitulo[];
  /** Despesas rurais de jan–fev do ano seguinte ainda não marcadas (candidatas). */
  candidatos: readonly ParcelaTitulo[];
  /** Atrasados do CPF (receber e pagar), para os pontos de atenção. */
  atrasadoReceber: Centavos;
  atrasadoPagar: Centavos;
  possiveisBaixas: number;
  receitasSuspeitas: number;
  /** Nome do produtor pelo CPF (para o anexo). */
  nomes: ReadonlyMap<string, string>;
}

const dataBR = (iso: string): string => iso.split('-').reverse().join('/');
const pct = (centesimos: number): string => `${(centesimos / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const opcao = (r: ResultadoIrpf): string => (r.maisVantajosa === 'presumido' ? '20% da receita bruta' : r.maisVantajosa === 'empate' ? 'empate' : 'resultado real');
const soma = (lista: readonly ParcelaTitulo[]): Centavos => lista.reduce((s, p) => s + p.valor, 0);
const porCpf = <T extends { cpf: string }>(lista: readonly T[], cpf: string): T | undefined => lista.find((x) => x.cpf === cpf);

// ---------------------------------------------------------------------------
// Resumo (todos os CPFs numa tabela) e KPIs
// ---------------------------------------------------------------------------

function resumo(d: DadosPlanejamentoProjecao): string {
  const tot = (lista: readonly IrpfProjetado[]): Centavos => lista.reduce((s, p) => s + melhorImposto(p.irpf), 0);
  const impostoBase = tot(d.base);
  const impostoSel = tot(d.comSelecionados);
  const impostoPot = tot(d.potencialJanFev);
  const temSel = d.selecionados.length > 0;
  return `
    <section class="rel-bloco">
      <div class="rel-kpis rel-kpis-5">
        <div class="rel-kpi rel-kpi-receita"><span>Receita do ano (projetada)</span><strong>${formatarReais(d.base.reduce((s, p) => s + p.irpf.receitaBruta, 0))}</strong></div>
        <div class="rel-kpi rel-kpi-despesa"><span>Despesas do ano (projetadas)</span><strong>${formatarReais(d.base.reduce((s, p) => s + p.irpf.despesas, 0))}</strong></div>
        <div class="rel-kpi rel-kpi-irpf"><span>IRPF estimado</span><strong>${formatarReais(impostoBase)}</strong><small>melhor opção de cada CPF, sem antecipar</small></div>
        <div class="rel-kpi ${impostoBase - impostoSel > 0 ? 'rel-kpi-receita' : ''}"><span>Com os selecionados</span><strong>${formatarReais(impostoSel)}</strong><small>${temSel ? `economia ${formatarReais(impostoBase - impostoSel)}` : 'nenhum título marcado'}</small></div>
        <div class="rel-kpi"><span>Potencial jan–fev/${d.ano + 1}</span><strong>${formatarReais(impostoBase - impostoPot)}</strong><small>economia se todas fossem pagas até 31/12</small></div>
      </div>
      <table class="rel-tabela rel-compacta rel-sem-quebra">
        <thead><tr><th>Produtor</th><th class="num">Resultado ${d.ano}</th><th>Melhor opção</th><th class="num">IRPF sem antecipar</th><th class="num">Com os selecionados</th><th class="num">Economia</th><th class="num">Potencial jan–fev</th></tr></thead>
        <tbody>
          ${d.base.map((b) => {
            const s = porCpf(d.comSelecionados, b.cpf) ?? b;
            const p = porCpf(d.potencialJanFev, b.cpf) ?? b;
            const antes = melhorImposto(b.irpf);
            return `<tr><td>${esc(b.nome)}</td><td class="num">${formatarReais(b.irpf.resultado)}</td><td>${opcao(b.irpf)}</td>
              <td class="num">${formatarReais(antes)}</td><td class="num">${formatarReais(melhorImposto(s.irpf))}</td>
              <td class="num">${formatarReais(antes - melhorImposto(s.irpf))}</td><td class="num">${formatarReais(antes - melhorImposto(p.irpf))}</td></tr>`;
          }).join('')}
        </tbody>
        ${d.base.length > 1 ? `<tbody class="linha-total"><tr><td colspan="3">Total (cada CPF calculado separadamente, art. 13)</td><td class="num">${formatarReais(impostoBase)}</td><td class="num">${formatarReais(impostoSel)}</td><td class="num">${formatarReais(impostoBase - impostoSel)}</td><td class="num">${formatarReais(impostoBase - impostoPot)}</td></tr></tbody>` : ''}
      </table>
    </section>`;
}

/** Para cada CPF: sem antecipar e, quando mudam algo, com os selecionados e com todo o jan–fev. */
function cenariosRealX20(d: DadosPlanejamentoProjecao): LinhaRealX20[] {
  return d.base.flatMap((b) => {
    const s = porCpf(d.comSelecionados, b.cpf);
    const p = porCpf(d.potencialJanFev, b.cpf);
    const temSel = d.selecionados.some((x) => x.cpf === b.cpf);
    return [
      { nome: b.nome, cenario: 'sem antecipar', irpf: b.irpf },
      ...(temSel && s ? [{ nome: b.nome, cenario: 'com os títulos selecionados', irpf: s.irpf }] : []),
      ...(p && b.despesasProximoAno > 0 ? [{ nome: b.nome, cenario: `com todas as despesas de jan–fev/${b.ano + 1}`, irpf: p.irpf }] : []),
    ];
  });
}

// ---------------------------------------------------------------------------
// Seção de um CPF
// ---------------------------------------------------------------------------

/** Cada CPF começa em página nova (o resumo e o plano de ação ficam na primeira). */
function secaoCpf(d: DadosPlanejamentoProjecao, b: IrpfProjetado): string {
  const s = porCpf(d.comSelecionados, b.cpf) ?? b;
  const pot = porCpf(d.potencialJanFev, b.cpf) ?? b;
  const r = s.irpf;
  const selDoCpf = d.selecionados.filter((p) => p.cpf === b.cpf);
  const candDoCpf = d.candidatos.filter((p) => p.cpf === b.cpf);
  const eq = linhaEquilibrio(r, s.equilibrio);
  const realizado = b.realizadoAte ? `Realizado (LCDPR até ${mesExtenso(b.realizadoAte)})` : `Realizado (sem LCDPR de ${b.ano})`;
  // Ajustes após análise (mesmos em todos os cenários): diferença efetiva entre a base e o LCDPR + Protheus.
  const ajRec = b.entrada.receitaBruta - b.realizado.receitas - b.previsto.receitas;
  const ajDesp = b.entrada.despesas - b.realizado.despesas - b.previsto.despesas;
  const temAj = b.ajustes.lista.length > 0;
  const colAj = (v: Centavos): string => (temAj ? `<td class="num">${formatarReais(v)}</td>` : '');
  return `
    <section class="rel-bloco rel-nova-pagina">
      <h2>${esc(b.nome)} <small class="rel-nota">CPF ${esc(formatarCpfCnpj(b.cpf))} · ano-calendário ${b.ano}</small></h2>
      <h3>De onde vem o resultado</h3>
      <table class="rel-tabela rel-compacta rel-sem-quebra">
        <thead><tr><th></th><th class="num">${esc(realizado)}</th><th class="num">Previsto (Protheus)</th>${temAj ? '<th class="num">Ajustes (análise)</th>' : ''}<th class="num">Antecipado</th><th class="num">Ano projetado</th></tr></thead>
        <tbody>
          <tr><td>Receita bruta</td><td class="num">${formatarReais(b.realizado.receitas)}</td><td class="num">${formatarReais(b.previsto.receitas)}</td>${colAj(ajRec)}<td class="num">—</td><td class="num">${formatarReais(r.receitaBruta)}</td></tr>
          <tr><td>Despesas</td><td class="num">${formatarReais(b.realizado.despesas)}</td><td class="num">${formatarReais(b.previsto.despesas)}</td>${colAj(ajDesp)}<td class="num">${formatarReais(soma(selDoCpf))}</td><td class="num">${formatarReais(r.despesas)}</td></tr>
          <tr><td><strong>Resultado</strong></td><td class="num">${formatarReais(b.realizado.receitas - b.realizado.despesas)}</td><td class="num">${formatarReais(b.previsto.receitas - b.previsto.despesas)}</td>${colAj(ajRec - ajDesp)}<td class="num">${selDoCpf.length ? formatarReais(-soma(selDoCpf)) : '—'}</td><td class="num"><strong>${formatarReais(r.resultado)}</strong></td></tr>
        </tbody>
      </table>
      ${tabelaAjustesRelatorio(b.ajustes.lista)}

      <h3>Resultado real x 20% da receita bruta${selDoCpf.length ? ' (com os selecionados)' : ''}</h3>
      <table class="rel-tabela rel-compacta rel-sem-quebra">
        <thead><tr><th></th><th class="num">Resultado real (art. 4º)</th><th class="num">20% da receita bruta (art. 5º)</th></tr></thead>
        <tbody>
          <tr><td>Resultado / receita bruta</td><td class="num">${formatarReais(r.resultado)}</td><td class="num">${formatarReais(r.receitaBruta)}</td></tr>
          <tr><td>(−) Prejuízo compensado</td><td class="num">${formatarReais(r.real.prejuizoCompensado)}</td><td class="num">—</td></tr>
          <tr><td>Base de cálculo</td><td class="num">${formatarReais(r.real.base)}</td><td class="num">${r.presumido.cabivel ? formatarReais(r.presumido.base) : 'não cabe'}</td></tr>
          ${linhasMemoria(r)}
          <tr class="linha-total"><td>Imposto estimado</td><td class="num">${formatarReais(r.real.impostoEstimado)}</td><td class="num">${r.presumido.cabivel ? formatarReais(r.presumido.impostoEstimado) : '—'}</td></tr>
        </tbody>
      </table>
      <h3>Indicadores</h3>
      <table class="rel-tabela rel-compacta rel-sem-quebra">
        <tbody>
          <tr><td>Melhor opção</td><td class="num"><strong>${opcao(r)}</strong></td></tr>
          <tr><td>${esc(eq[0])}</td><td class="num">${esc(eq[1])}</td></tr>
          <tr><td>Prejuízo de anos anteriores</td><td class="num">${formatarReais(s.entrada.prejuizoAnterior ?? 0)}</td></tr>
          <tr><td>Prejuízo para os próximos anos (resultado real)</td><td class="num">${formatarReais(r.real.prejuizoRemanescente)}</td></tr>
          ${r.presumido.cabivel && r.presumido.prejuizoPerdido > 0 ? `<tr><td>Prejuízo perdido se optar pelos 20%</td><td class="num">${formatarReais(r.presumido.prejuizoPerdido)}</td></tr>` : ''}
          <tr><td>Provisões PR do ano ${b.provisoesIncluidas ? '(somadas)' : '(fora da soma)'}: receber / pagar</td><td class="num">${formatarReais(b.provisoes.receitas)} / ${formatarReais(b.provisoes.despesas)}</td></tr>
          ${b.receitasDezembro > 0 ? `<tr><td>Receitas previstas para dezembro</td><td class="num">${formatarReais(b.receitasDezembro)}</td></tr>` : ''}
          ${candDoCpf.length ? `<tr><td>Despesas de jan–fev/${b.ano + 1} ainda não marcadas (${candDoCpf.length})</td><td class="num">${formatarReais(soma(candDoCpf))}</td></tr>` : ''}
        </tbody>
      </table>

      <h3>Antecipação de despesas</h3>
      <table class="rel-tabela rel-compacta rel-sem-quebra">
        <thead><tr><th>Cenário</th><th class="num">Despesas antecipadas</th><th class="num">Imposto estimado</th><th class="num">Economia</th></tr></thead>
        <tbody>
          <tr><td>Sem antecipar</td><td class="num">—</td><td class="num">${formatarReais(melhorImposto(b.irpf))}</td><td class="num">—</td></tr>
          <tr><td>Títulos selecionados (${selDoCpf.length})</td><td class="num">${formatarReais(soma(selDoCpf))}</td><td class="num">${formatarReais(melhorImposto(r))}</td><td class="num">${formatarReais(melhorImposto(b.irpf) - melhorImposto(r))}</td></tr>
          <tr><td>Todas as despesas de jan–fev/${b.ano + 1}</td><td class="num">${formatarReais(b.despesasProximoAno)}</td><td class="num">${formatarReais(melhorImposto(pot.irpf))}</td><td class="num">${formatarReais(melhorImposto(b.irpf) - melhorImposto(pot.irpf))}</td></tr>
        </tbody>
      </table>
      ${b.tabela.exata ? '' : `<p class="rel-nota">Tabela progressiva de ${b.ano} não cadastrada: usada a de ${b.tabela.anoTabela}.</p>`}
    </section>`;
}

// ---------------------------------------------------------------------------
// Pontos de atenção, plano de ação, cuidados
// ---------------------------------------------------------------------------

function planoDeAcao(d: DadosPlanejamentoProjecao): string[] {
  const acoes: string[] = [];
  const fim = `31/12/${d.ano}`;
  const sel = soma(d.selecionados);
  const economiaSel = d.base.reduce((s, b) => s + melhorImposto(b.irpf) - melhorImposto((porCpf(d.comSelecionados, b.cpf) ?? b).irpf), 0);
  if (d.selecionados.length) {
    acoes.push(`Negociar com os fornecedores o pagamento dos ${d.selecionados.length} título(s) selecionados (${formatarReais(sel)}) até ${fim}, com nota fiscal em nome do produtor (ou do condomínio, com rateio) e comprovante bancário. ${economiaSel > 0 ? `Economia estimada: ${formatarReais(economiaSel)}.` : 'Hoje isso NÃO reduz o IRPF estimado (veja o ponto de equilíbrio de cada CPF): só vale se houver motivo econômico.'}`);
    acoes.push('Confirmar o caixa: os pagamentos antecipados saem do caixa de dezembro (ver "Caixa mês a mês" na tela das Projeções).');
  } else if (d.candidatos.length) {
    acoes.push(`Avaliar as ${d.candidatos.length} despesa(s) de jan–fev/${d.ano + 1} (${formatarReais(soma(d.candidatos))}) e marcar na tela as que têm motivo econômico para pagar até ${fim}.`);
  }
  if (d.base.some((b) => b.irpf.maisVantajosa === 'presumido')) {
    acoes.push('Para quem fica nos 20% da receita bruta: não antecipar despesa só por causa do imposto (não reduz o IRPF até o ponto de equilíbrio).');
  }
  if (d.atrasadoReceber > 0) acoes.push(`Cobrar ou dar baixa nos ${formatarReais(d.atrasadoReceber)} a receber em atraso: o que entrar até ${fim} é receita de ${d.ano}.`);
  if (d.possiveisBaixas > 0) acoes.push(`Conferir ${d.possiveisBaixas} título(s) atrasado(s) com lançamento de mesmo valor no LCDPR: podem estar pagos ou recebidos sem baixa no Protheus.`);
  if (d.receitasSuspeitas > 0) acoes.push(`Revisar ${d.receitasSuspeitas} recebimento(s) com histórico de arrendamento, aluguel ou venda de bem: podem não ser receita da atividade rural (IN SRF nº 83/2001).`);
  acoes.push(`Fechar o LCDPR de ${d.ano} até 31/12 e refazer esta simulação com o arquivo completo antes de decidir a opção na DIRPF.`);
  return acoes;
}

function cuidados(): string {
  const linhas = [
    ...CUIDADOS,
    { titulo: 'Motivo econômico', texto: 'Antecipar pagamento só para reduzir imposto, sem razão negocial (desconto, preço, necessidade da safra), pode ser desconsiderado pela fiscalização.', base: 'CTN, art. 116, parágrafo único' },
  ];
  return `
    <table class="rel-tabela rel-compacta">
      <thead><tr><th>Cuidado</th><th>Base legal</th></tr></thead>
      <tbody>${linhas.map((c) => `<tr><td><strong>${esc(c.titulo)}.</strong> ${esc(c.texto)}</td><td>${esc(c.base)}</td></tr>`).join('')}</tbody>
    </table>`;
}

// ---------------------------------------------------------------------------
// Anexo: títulos selecionados
// ---------------------------------------------------------------------------

export function anexoSelecionados(d: DadosPlanejamentoProjecao, novaPagina = true): string {
  const lista = [...d.selecionados].sort((a, b) => a.cpf.localeCompare(b.cpf) || a.titulo.vencimento.localeCompare(b.titulo.vencimento) || b.valor - a.valor);
  const cpfs = [...new Set(lista.map((p) => p.cpf))];
  const corpo = lista.length ? cpfs.map((cpf) => {
    const doCpf = lista.filter((p) => p.cpf === cpf);
    const b = d.base.find((x) => x.cpf === cpf);
    const s = d.comSelecionados.find((x) => x.cpf === cpf);
    const efeito = b && s ? ` · IRPF estimado de ${formatarReais(melhorImposto(b.irpf))} para ${formatarReais(melhorImposto(s.irpf))} (economia ${formatarReais(melhorImposto(b.irpf) - melhorImposto(s.irpf))})` : '';
    return `
      <h3>${esc(d.nomes.get(cpf) ?? cpf)} <small class="rel-nota">CPF ${esc(formatarCpfCnpj(cpf))}${efeito}</small></h3>
      <table class="rel-tabela rel-compacta">
        <thead><tr><th>Vencimento original</th><th>Filial</th><th>Título</th><th>Fornecedor</th><th>Natureza</th><th class="num">% do CPF</th><th class="num">Valor do título</th><th class="num">Parte do CPF</th></tr></thead>
        <tbody>
          ${doCpf.map((p) => `<tr>
            <td>${esc(dataBR(p.titulo.vencimento))}</td><td>${esc(p.titulo.filial)}</td>
            <td>${esc(p.titulo.titulo)}${p.titulo.parcela ? `/${esc(p.titulo.parcela)}` : ''}</td>
            <td>${esc(p.titulo.participante)}</td><td>${esc(p.titulo.natureza?.descricao ?? '')}</td>
            <td class="num">${pct(p.percentual)}</td><td class="num">${formatarReais(p.titulo.saldo)}</td><td class="num">${formatarReais(p.valor)}</td></tr>`).join('')}
        </tbody>
        <tbody class="linha-total"><tr><td colspan="7">Total antecipado (${doCpf.length})</td><td class="num">${formatarReais(soma(doCpf))}</td></tr></tbody>
      </table>`;
  }).join('') : '<p>Nenhum título marcado.</p>';
  return `
    <section class="rel-bloco ${novaPagina ? 'rel-nova-pagina' : ''}">
      <h2>Anexo: títulos selecionados para antecipar para ${mesExtenso(`${d.ano}-12`)}</h2>
      ${corpo}
      ${lista.length && cpfs.length > 1 ? `<p class="rel-conclusao"><strong>Total geral antecipado: ${formatarReais(soma(lista))}</strong></p>` : ''}
    </section>`;
}

// ---------------------------------------------------------------------------
// Documento completo
// ---------------------------------------------------------------------------

function cab(d: DadosPlanejamentoProjecao, titulo: string): string {
  return cabecalho(titulo, [
    ['Produtor', d.rotuloProdutor],
    ['Ano-calendário', String(d.ano)],
    ['Títulos em aberto em', dataBR(d.hoje)],
    ['Natureza', 'simulação (não altera o LCDPR); imposto estimado só da atividade rural'],
  ]);
}

export function htmlPlanejamentoProjecao(d: DadosPlanejamentoProjecao): string {
  const acoes = planoDeAcao(d);
  return `
    ${cab(d, 'Planejamento do IRPF da Atividade Rural (LCDPR + Protheus)')}
    ${resumo(d)}
    ${quadroRealX20(cenariosRealX20(d), 'Resultado real x 20% da receita bruta, por cenário')}
    <section class="rel-bloco">
      <h2>Plano de ação até 31/12/${d.ano}</h2>
      <ol class="rel-destaques">${acoes.map((a) => `<li>${esc(a)}</li>`).join('')}</ol>
    </section>
    ${d.base.map((b) => secaoCpf(d, b)).join('')}
    ${anexoSelecionados(d)}
    ${/* Cuidados, premissas e avisos: só com "Incluir cuidados e base legal" e em página própria
       (pedido da Ananda, 07/12/2026: relatório limpo, sem texto amontoado no último CPF). */ ''}
    ${cuidadosNoRelatorio() ? `
    <section class="rel-bloco rel-nova-pagina">
      <h2>Cuidados e base legal</h2>
      <p class="rel-nota">${esc(AVISO_PROJECAO)} ${esc(AVISO_ESTIMATIVA)}</p>
      <h3>Premissas da simulação</h3>
      <ul class="rel-destaques">${d.premissas.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      ${cuidados()}
    </section>` : ''}
    ${RODAPE}`;
}

/** Só o anexo dos títulos selecionados, com cabeçalho e rodapé próprios. */
export function htmlSelecionados(d: DadosPlanejamentoProjecao): string {
  return `
    ${cab(d, 'Títulos selecionados para antecipar (simulação)')}
    ${anexoSelecionados(d, false)}
    ${RODAPE}`;
}

export function imprimirPlanejamentoProjecao(d: DadosPlanejamentoProjecao): void {
  imprimir(htmlPlanejamentoProjecao(d), `planejamento-irpf-projecao-${d.ano}-${slug(d.rotuloProdutor)}`);
}

export function imprimirSelecionados(d: DadosPlanejamentoProjecao): void {
  imprimir(htmlSelecionados(d), `titulos-antecipar-${d.ano}-${slug(d.rotuloProdutor)}`);
}
