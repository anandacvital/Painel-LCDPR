/**
 * RELATÓRIO DE PLANEJAMENTO IRPF (A4 retrato), mesmo cabeçalho e rodapé de
 * sigilo dos outros relatórios. Imprime o que está na aba: por produtor, a
 * projeção (se prévia), real x 20%, ponto de equilíbrio, prejuízo e a
 * simulação digitada; no fim, os cuidados com base legal.
 */
import { formatarReais } from '../domain/dinheiro';
import { formatarCpfCnpj } from '../domain/documentos';
import { AVISO_ESTIMATIVA } from '../domain/irpf';
import { CUIDADOS, melhorImposto, type PlanoProdutor } from '../domain/planejamento';
import { compararCenarios, melhorCenario, type Cenario } from '../domain/cenarios';
import { esc } from '../ui/html';
import type { Visao } from '../ui/painel/contexto';
import { cabecalho, cuidadosNoRelatorio, imprimir, RODAPE, slug } from './impressao';
import { linhaEquilibrio, linhasMemoria, quadroRealX20 } from './realX20';
import { tabelaAjustesRelatorio } from './ajustesCaixa';

/** Só os campos do estado da aba que o relatório usa. */
export interface DadosSimulacao {
  cpfSimulacao: string;
  anteciparDespesas: number;
  postergarReceitas: number;
  usarProjecao: boolean;
  /** Cenários salvos (o relatório mostra os do produtor e ano de cada seção). */
  cenarios?: readonly Cenario[];
}

const dataBR = (iso: string): string => iso.split('-').reverse().join('/');
const opcaoTexto = (r: PlanoProdutor['irpf']): string =>
  r.maisVantajosa === 'presumido' ? '20% da receita bruta' : r.maisVantajosa === 'empate' ? 'empate' : 'resultado real';

function secaoProdutor(p: PlanoProdutor, sim: DadosSimulacao, novaPagina = false): string {
  const r = p.irpf;
  const pr = p.projecao;
  const projecao = p.previa && pr ? `
    <h3>Projeção até dezembro</h3>
    <table class="rel-tabela rel-compacta">
      <thead><tr><th></th><th class="num">Realizado até ${esc(dataBR(p.previa.fim))}</th><th class="num">Projeção (restante)</th><th class="num">Ano projetado</th></tr></thead>
      <tbody>
        <tr><td>Receita bruta</td><td class="num">${formatarReais(p.realizado.receitas)}</td><td class="num">${formatarReais(pr.receitaBruta - p.realizado.receitas)}</td><td class="num">${formatarReais(pr.receitaBruta)}</td></tr>
        <tr><td>Despesas</td><td class="num">${formatarReais(p.realizado.despesas)}</td><td class="num">${formatarReais(pr.despesas - p.realizado.despesas)}</td><td class="num">${formatarReais(pr.despesas)}</td></tr>
      </tbody>
    </table>` : '';

  const s = p.simulacao;
  const temSim = sim.cpfSimulacao === p.cpf && (sim.anteciparDespesas > 0 || sim.postergarReceitas > 0);
  const simulacao = temSim ? `
    <h3>Simulação</h3>
    <table class="rel-tabela rel-compacta rel-sem-quebra">
      <tbody>
        <tr><td>Antecipar despesas</td><td class="num">${formatarReais(sim.anteciparDespesas)}</td></tr>
        <tr><td>Postergar receitas</td><td class="num">${formatarReais(sim.postergarReceitas)}</td></tr>
        <tr><td>Imposto estimado antes</td><td class="num">${formatarReais(melhorImposto(s.antes))}</td></tr>
        <tr><td>Imposto estimado depois (${esc(opcaoTexto(s.depois))})</td><td class="num">${formatarReais(melhorImposto(s.depois))}</td></tr>
        <tr class="linha-total"><td>${s.variacaoImposto >= 0 ? 'Economia' : 'Aumento'}</td><td class="num">${formatarReais(Math.abs(s.variacaoImposto))}</td></tr>
      </tbody>
    </table>` : '';

  const meus = (sim.cenarios ?? []).filter((c) => c.cpf === p.cpf && c.ano === p.ano);
  const linhas = meus.length ? compararCenarios(p.entrada, meus, p.caixaFimAno?.valor ?? null) : [];
  const destaque = melhorCenario(linhas);
  const td = (f: (l: (typeof linhas)[number]) => string): string => linhas.map((l) => `<td class="num">${f(l)}</td>`).join('');
  const cenarios = linhas.length ? `
    <h3>Cenários comparados</h3>
    <table class="rel-tabela rel-compacta rel-sem-quebra">
      <thead><tr><th></th>${linhas.map((l) => `<th class="num">${esc(l.nome)}${l.id && l.id === destaque ? ' ★' : ''}</th>`).join('')}</tr></thead>
      <tbody>
        <tr><td>Antecipar despesas</td>${td((l) => formatarReais(l.anteciparDespesas))}</tr>
        <tr><td>Postergar receitas</td>${td((l) => formatarReais(l.postergarReceitas))}</tr>
        <tr><td>Melhor opção</td>${td((l) => (l.opcao === 'presumido' ? '20% da receita' : l.opcao === 'empate' ? 'empate' : 'resultado real'))}</tr>
        <tr><td>Imposto estimado</td>${td((l) => formatarReais(l.imposto))}</tr>
        <tr><td>Economia definitiva</td>${td((l) => (l.id ? formatarReais(l.economiaDefinitiva) : '—'))}</tr>
        <tr><td>Economia só adiada para ${p.ano + 1}</td>${td((l) => (l.id ? formatarReais(l.economiaAdiada) : '—'))}</tr>
        <tr><td>Saldo do Livro Caixa em 31/12${p.caixaFimAno?.projetado ? ' (projetado)' : ''}</td>${td((l) => (l.caixa31Dez === null ? '—' : formatarReais(l.caixa31Dez)))}</tr>
      </tbody>
    </table>
    ${destaque ? '<p class="rel-nota">★ maior economia definitiva</p>' : ''}` : '';

  const eq = linhaEquilibrio(r, p.equilibrio);
  return `
    <section class="rel-bloco ${novaPagina ? 'rel-nova-pagina' : ''}">
      <h2>${esc(p.nome)} <small class="rel-nota">CPF ${esc(formatarCpfCnpj(p.cpf))} · LCDPR ${p.obrigatoriedade.obrigado ? 'obrigatório' : 'opcional'} (receita bruta ${formatarReais(p.obrigatoriedade.receitaBruta)})</small></h2>
      ${projecao}
      ${tabelaAjustesRelatorio(p.ajustes.lista)}
      <h3>Resultado real x 20% da receita bruta</h3>
      <table class="rel-tabela rel-compacta rel-sem-quebra">
        <thead><tr><th></th><th class="num">Resultado real</th><th class="num">20% da receita bruta</th></tr></thead>
        <tbody>
          ${p.ajustes.receitas ? `<tr><td>Receita do Livro Caixa</td><td class="num">${formatarReais(p.ajustes.antes.receitaBruta)}</td><td class="num">${formatarReais(p.ajustes.antes.receitaBruta)}</td></tr>
          <tr><td>(±) Ajustes na receita</td><td class="num">${formatarReais(r.receitaBruta - p.ajustes.antes.receitaBruta)}</td><td class="num">${formatarReais(r.receitaBruta - p.ajustes.antes.receitaBruta)}</td></tr>` : ''}
          <tr><td>Receita bruta${p.ajustes.receitas ? ' ajustada' : ''}</td><td class="num">${formatarReais(r.receitaBruta)}</td><td class="num">${formatarReais(r.receitaBruta)}</td></tr>
          ${p.ajustes.despesas ? `<tr><td>Despesas do Livro Caixa</td><td class="num">${formatarReais(p.ajustes.antes.despesas)}</td><td class="num">—</td></tr>
          <tr><td>(±) Ajustes na despesa</td><td class="num">${formatarReais(r.despesas - p.ajustes.antes.despesas)}</td><td class="num">—</td></tr>` : ''}
          <tr><td>Despesas${p.ajustes.despesas ? ' ajustadas' : ''}</td><td class="num">${formatarReais(r.despesas)}</td><td class="num">—</td></tr>
          <tr><td>Prejuízo compensado</td><td class="num">${formatarReais(r.real.prejuizoCompensado)}</td><td class="num">—</td></tr>
          <tr><td>Base de cálculo</td><td class="num">${formatarReais(r.real.base)}</td><td class="num">${r.presumido.cabivel ? formatarReais(r.presumido.base) : 'não cabe'}</td></tr>
          ${linhasMemoria(r)}
        </tbody>
        <tfoot><tr><th>Imposto estimado</th><th class="num">${formatarReais(r.real.impostoEstimado)}</th><th class="num">${r.presumido.cabivel ? formatarReais(r.presumido.impostoEstimado) : '—'}</th></tr></tfoot>
      </table>
      <h3>Indicadores</h3>
      <table class="rel-tabela rel-compacta rel-sem-quebra">
        <tbody>
          <tr><td>Melhor opção</td><td class="num"><strong>${esc(opcaoTexto(r))}</strong></td></tr>
          <tr><td>${esc(eq[0])}</td><td class="num">${esc(eq[1])}</td></tr>
          <tr><td>Prejuízo a compensar no início de ${p.ano}</td><td class="num">${formatarReais(p.prejuizo.saldoNoInicio)}</td></tr>
          <tr><td>Prejuízo compensado no ano (resultado real)</td><td class="num">${formatarReais(r.real.prejuizoCompensado)}</td></tr>
          <tr><td>Prejuízo para os próximos anos</td><td class="num">${formatarReais(r.real.prejuizoRemanescente)}</td></tr>
          ${r.presumido.cabivel && r.presumido.prejuizoPerdido > 0 ? `<tr><td>Prejuízo perdido se optar pelos 20%</td><td class="num">${formatarReais(r.presumido.prejuizoPerdido)}</td></tr>` : ''}
          ${p.prejuizo.lacunas.length ? `<tr><td>Anos sem arquivo no painel</td><td class="num">${p.prejuizo.lacunas.join(', ')}</td></tr>` : ''}
        </tbody>
      </table>
      ${simulacao}
      ${cenarios}
      ${!p.tabela.exata ? `<p class="rel-nota">Tabela progressiva de ${p.ano} não cadastrada: usada a de ${p.tabela.anoTabela}.</p>` : ''}
    </section>`;
}

export function htmlPlanejamento(v: Visao, planos: readonly PlanoProdutor[], sim: DadosSimulacao): string {
  const previa = planos.find((p) => p.previa)?.previa;
  return `
    ${cabecalho('Planejamento do IRPF da Atividade Rural', [
      ['Produtor', v.rotulo],
      ['Ano-calendário', previa ? `${v.ano} (prévia até ${dataBR(previa.fim)})` : String(v.ano)],
      ['Base do cálculo', previa ? (sim.usarProjecao ? 'projeção até dezembro' : 'realizado até a prévia') : 'ano realizado'],
      ['Imposto', 'estimativa pela tabela progressiva anual, só a atividade rural'],
    ])}
    ${corpoPlanejamento(planos, sim)}
    ${RODAPE}`;
}

/** Conteúdo do planejamento sem cabeçalho e rodapé (também usado no Relatório Completo). */
export function corpoPlanejamento(planos: readonly PlanoProdutor[], sim: DadosSimulacao): string {
  return `
    ${quadroRealX20(planos.map((p) => ({ nome: p.nome, irpf: p.irpf })))}
    ${(() => {
      // Simulação digitada na tela: os dois cenários (real e 20%) antes e depois.
      const p = planos.find((x) => x.cpf === sim.cpfSimulacao && (sim.anteciparDespesas > 0 || sim.postergarReceitas > 0));
      return p ? quadroRealX20([
        { nome: p.nome, cenario: 'sem a simulação', irpf: p.simulacao.antes },
        { nome: p.nome, cenario: 'com a simulação', irpf: p.simulacao.depois },
      ], 'Simulação: resultado real x 20% antes e depois') : '';
    })()}
    ${/* Vários produtores: o quadro geral vem primeiro e cada CPF começa em página nova. */ ''}
    ${planos.map((p) => secaoProdutor(p, sim, planos.length > 1)).join('')}
    ${cuidadosNoRelatorio() ? secaoCuidados() : ''}`;
}

/**
 * Cuidados e base legal: só se a pessoa marcar "Incluir cuidados e base legal" (pedido da Ananda,
 * 07/12/2026: relatório limpo) e SEMPRE em página própria, para não amontoar com o último CPF.
 */
function secaoCuidados(): string {
  return `
    <section class="rel-bloco rel-nova-pagina">
      <h2>Cuidados e base legal</h2>
      <p class="rel-nota">${esc(AVISO_ESTIMATIVA)}</p>
      <table class="rel-tabela rel-compacta">
        <thead><tr><th>Cuidado</th><th>Base legal</th></tr></thead>
        <tbody>${CUIDADOS.map((c) => `<tr><td><strong>${esc(c.titulo)}.</strong> ${esc(c.texto)}</td><td>${esc(c.base)}</td></tr>`).join('')}</tbody>
      </table>
    </section>`;
}

export function imprimirPlanejamento(v: Visao, planos: readonly PlanoProdutor[], sim: DadosSimulacao): void {
  imprimir(htmlPlanejamento(v, planos, sim), `planejamento-irpf-${v.ano}-${slug(v.rotulo)}`);
}
