/**
 * PROJEÇÕES (LCDPR + Protheus): peças de HTML e gráfico usadas na TELA e no RELATÓRIO impresso.
 *
 * Ficam aqui (e não na tela) para o PDF sair com exatamente os mesmos números da tela.
 * É uma SIMULAÇÃO: nada daqui entra nos relatórios oficiais do Livro Caixa nem na ficha da DIRPF.
 */
import { formatarReais, type Centavos } from '../domain/dinheiro';
import { formatarCpfCnpj } from '../domain/documentos';
import { AVISO_ESTIMATIVA, PERCENTUAL_PRESUMIDO, textoMemoriaImposto } from '../domain/irpf';
import { mesExtenso, type IrpfProjetado, type MesProjecao } from '../domain/projecao';
import { COR, desenharGrafico, eixoMeses, eixoValor } from '../ui/graficos/echarts';
import { esc } from '../ui/html';
import { cabecalho, imprimir, RODAPE, slug } from './impressao';

const TIPO_MES: Record<MesProjecao['tipo'], string> = { realizado: 'LCDPR', misto: 'LCDPR + Protheus', projetado: 'Protheus', 'sem-dados': 'sem dados' };

/** Tabela mês a mês: realizado (LCDPR), projetado (títulos) e saldo acumulado. */
export function tabelaMensalProjecao(meses: readonly MesProjecao[]): string {
  const soma = (k: keyof Pick<MesProjecao, 'receitas' | 'despesas' | 'provReceitas' | 'provDespesas' | 'foraEntradas' | 'foraSaidas'>): Centavos =>
    meses.reduce((s, m) => s + m[k], 0);
  return `
    <div class="tabela-rolagem">
      <table class="tabela tabela-compacta tabela-projecao">
        <thead><tr>
          <th>Mês</th><th>Fonte</th>
          <th class="num">Receitas</th><th class="num">Despesas</th><th class="num">Resultado</th>
          <th class="num">Provisões (receber / pagar)</th>
          <th class="num">Fora do resultado (entra / sai)</th>
          <th class="num">Caixa da atividade acumulado</th><th class="num">Caixa total acumulado</th>
        </tr></thead>
        <tbody>
          ${meses.map((m) => `
            <tr class="mes-${m.tipo}">
              <td>${esc(mesExtenso(m.mes))}</td><td>${TIPO_MES[m.tipo]}</td>
              <td class="num agro">${formatarReais(m.receitas)}</td>
              <td class="num negativo">${formatarReais(m.despesas)}</td>
              <td class="num">${formatarReais(m.receitas - m.despesas)}</td>
              <td class="num">${m.provReceitas || m.provDespesas ? `${formatarReais(m.provReceitas)} / ${formatarReais(m.provDespesas)}` : '—'}</td>
              <td class="num">${m.foraEntradas || m.foraSaidas ? `${formatarReais(m.foraEntradas)} / ${formatarReais(m.foraSaidas)}` : '—'}</td>
              <td class="num ${m.saldoAtividade < 0 ? 'negativo' : ''}">${formatarReais(m.saldoAtividade)}</td>
              <td class="num ${m.saldoTotal < 0 ? 'negativo' : ''}">${formatarReais(m.saldoTotal)}</td>
            </tr>`).join('')}
        </tbody>
        <tbody class="linha-total"><tr>
          <td colspan="2">Total</td>
          <td class="num agro">${formatarReais(soma('receitas'))}</td>
          <td class="num negativo">${formatarReais(soma('despesas'))}</td>
          <td class="num">${formatarReais(soma('receitas') - soma('despesas'))}</td>
          <td class="num">${formatarReais(soma('provReceitas'))} / ${formatarReais(soma('provDespesas'))}</td>
          <td class="num">${formatarReais(soma('foraEntradas'))} / ${formatarReais(soma('foraSaidas'))}</td>
          <td></td><td></td>
        </tr></tbody>
      </table>
    </div>`;
}

/**
 * Gráfico: barras de receitas (verde) e despesas (vermelho) por mês, mais claras nos meses
 * projetados, e linhas do caixa acumulado (da atividade e total).
 */
export function desenharGraficoProjecao(el: HTMLElement, meses: readonly MesProjecao[]): void {
  const rotulos = meses.map((m) => mesExtenso(m.mes));
  const opac = (m: MesProjecao): number => (m.tipo === 'realizado' ? 1 : m.tipo === 'misto' ? 0.75 : 0.5);
  desenharGrafico(el, {
    tooltip: { trigger: 'axis' },
    legend: { show: true, bottom: 0 },
    xAxis: eixoMeses(rotulos),
    yAxis: eixoValor(),
    series: [
      { name: 'Receitas', type: 'bar', data: meses.map((m) => ({ value: m.receitas, itemStyle: { opacity: opac(m) } })), itemStyle: { color: COR.receita, borderRadius: 3 } },
      { name: 'Despesas', type: 'bar', data: meses.map((m) => ({ value: m.despesas, itemStyle: { opacity: opac(m) } })), itemStyle: { color: COR.despesa, borderRadius: 3 } },
      { name: 'Caixa da atividade (acumulado)', type: 'line', data: meses.map((m) => m.saldoAtividade), lineStyle: { width: 3, color: COR.azul2 }, itemStyle: { color: COR.azul2 } },
      { name: 'Caixa total (com empréstimos e aplicações)', type: 'line', data: meses.map((m) => m.saldoTotal), lineStyle: { width: 2, type: 'dashed', color: COR.navy }, itemStyle: { color: COR.navy } },
    ],
  });
}

function linha(rotulo: string, valor: Centavos, classe = ''): string {
  return `<div class="plano-linha ${classe}"><span>${esc(rotulo)}</span><span class="num">${formatarReais(valor)}</span></div>`;
}

const pct = (f: number): string => `${(f * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

/** IRPF projetado de um CPF: realizado + previsto, real x 20%, com as dicas de dezembro. */
export function blocoIrpfProjetado(p: IrpfProjetado): string {
  const r = p.irpf;
  const melhorReal = r.maisVantajosa === 'real';
  const melhorPres = r.maisVantajosa === 'presumido';
  const selo = (ok: boolean): string => (ok ? '<span class="selo selo-melhor">Mais vantajosa</span>' : r.maisVantajosa === 'empate' ? '<span class="selo">Empate</span>' : '');
  const realizado = p.realizadoAte ? `Realizado (LCDPR até ${mesExtenso(p.realizadoAte)})` : `Realizado (sem LCDPR de ${p.ano})`;
  // Coluna "Ajustes (análise)" só quando há ajuste do Livro Caixa para este CPF e ano. O valor da coluna
  // é a diferença efetiva (se um ajuste zerou a receita ou a despesa, mostra o que de fato entrou).
  const aj = p.ajustes.lista.length > 0;
  const dicas: string[] = [];
  if (r.resultado > 0 && p.equilibrio > 0) {
    dicas.push(`Os 20% da receita são a melhor opção: só valeria antecipar despesas se fossem mais ${formatarReais(p.equilibrio)} pagos até 31/12 (ponto de equilíbrio).`);
  }
  if (p.despesasProximoAno > 0) {
    dicas.push(`Há ${formatarReais(p.despesasProximoAno)} de despesas rurais no Protheus com vencimento em jan–fev/${p.ano + 1}. Pagas até 31/12/${p.ano}, seriam despesa de ${p.ano} (regime de caixa, Lei nº 8.023/1990, art. 4º), desde que haja motivo econômico real.`);
  }
  if (p.receitasDezembro > 0) {
    dicas.push(`${formatarReais(p.receitasDezembro)} de receitas estão previstas para dezembro (vencendo no mês ou já em atraso): o que só for recebido em janeiro passa a ser receita de ${p.ano + 1}.`);
  }
  return `
    <article class="card irpf-projetado">
      <h3>${esc(p.nome)} <small>CPF ${esc(formatarCpfCnpj(p.cpf))} · ano-calendário ${p.ano}</small></h3>
      <div class="tabela-rolagem">
        <table class="tabela tabela-compacta">
          <thead><tr><th></th><th class="num">${esc(realizado)}</th><th class="num">Previsto (Protheus)</th>${aj ? '<th class="num">Ajustes (análise)</th>' : ''}<th class="num">Ano projetado</th><th class="num">Provisões ${p.provisoesIncluidas ? '(já somadas)' : '(fora da soma)'}</th></tr></thead>
          <tbody>
            <tr><td>Receita bruta</td><td class="num agro">${formatarReais(p.realizado.receitas)}</td><td class="num">${formatarReais(p.previsto.receitas)}</td>${aj ? `<td class="num">${formatarReais(p.entrada.receitaBruta - p.realizado.receitas - p.previsto.receitas)}</td>` : ''}<td class="num agro">${formatarReais(p.entrada.receitaBruta)}</td><td class="num">${formatarReais(p.provisoes.receitas)}</td></tr>
            <tr><td>Despesas</td><td class="num negativo">${formatarReais(p.realizado.despesas)}</td><td class="num">${formatarReais(p.previsto.despesas)}</td>${aj ? `<td class="num">${formatarReais(p.entrada.despesas - p.realizado.despesas - p.previsto.despesas)}</td>` : ''}<td class="num negativo">${formatarReais(p.entrada.despesas)}</td><td class="num">${formatarReais(p.provisoes.despesas)}</td></tr>
            <tr class="linha-total"><td>Resultado</td><td class="num">${formatarReais(p.realizado.receitas - p.realizado.despesas)}</td><td class="num">${formatarReais(p.previsto.receitas - p.previsto.despesas)}</td>${aj ? `<td class="num">${formatarReais(r.resultado - (p.realizado.receitas - p.realizado.despesas) - (p.previsto.receitas - p.previsto.despesas))}</td>` : ''}<td class="num">${formatarReais(r.resultado)}</td><td class="num">${formatarReais(p.provisoes.receitas - p.provisoes.despesas)}</td></tr>
          </tbody>
        </table>
      </div>
      <div class="plano-opcoes">
        <div class="plano-opcao ${melhorReal ? 'melhor' : ''}">
          <div class="plano-opcao-topo"><h4>Resultado real</h4>${selo(melhorReal)}</div>
          ${linha('= Resultado', r.resultado, 'plano-subtotal')}
          ${r.real.prejuizoCompensado ? linha('(−) Prejuízo compensado', r.real.prejuizoCompensado) : ''}
          ${linha('Base de cálculo', r.real.base, 'plano-subtotal')}
          ${linha('Imposto estimado', r.real.impostoEstimado, 'plano-imposto')}
        <p class="memoria-imposto">${esc(textoMemoriaImposto(r.real.memoria))}</p>
        </div>
        <div class="plano-opcao ${melhorPres ? 'melhor' : ''}">
          <div class="plano-opcao-topo"><h4>20% da receita bruta</h4>${selo(melhorPres)}</div>
          ${r.presumido.cabivel ? `
            ${linha(`Receita bruta × ${pct(PERCENTUAL_PRESUMIDO)}`, r.presumido.base, 'plano-subtotal')}
            ${linha('Imposto estimado', r.presumido.impostoEstimado, 'plano-imposto')}
          <p class="memoria-imposto">${esc(textoMemoriaImposto(r.presumido.memoria))}</p>
            ${r.presumido.prejuizoPerdido > 0 ? `<p class="plano-alerta">Optar pelos 20% faz perder todo o prejuízo acumulado (${formatarReais(r.presumido.prejuizoPerdido)}): Lei nº 8.023/1990, art. 16, parágrafo único.</p>` : ''}
          ` : '<p class="plano-nao-cabe">Não cabe: a opção só existe para resultado positivo (art. 5º).</p>'}
        </div>
      </div>
      ${dicas.length ? `<ul class="dicas-projecao">${dicas.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
      ${p.tabela.exata ? '' : `<p class="ajuda">Tabela progressiva de ${p.ano} não cadastrada: usada a de ${p.tabela.anoTabela}.</p>`}
    </article>`;
}

export const AVISO_PROJECAO =
  'Simulação: junta o realizado do LCDPR com os títulos em aberto do Protheus, usando o vencimento como data provável de pagamento e recebimento. Não altera o Livro Caixa, os relatórios oficiais nem a ficha da DIRPF.';

export interface DadosRelatorioProjecao {
  rotuloProdutor: string;
  ano: number;
  hoje: string;
  meses: readonly MesProjecao[];
  irpf: readonly IrpfProjetado[];
  avisos: readonly string[];
  /** Linhas de configuração para o cabeçalho (provisões, atrasados, filiais fora). */
  premissas: readonly string[];
  resumoAtrasados: string;
}

export function htmlRelatorioProjecao(d: DadosRelatorioProjecao): string {
  const [a, m, dia] = d.hoje.split('-');
  return `
    ${cabecalho('Projeção de caixa e IRPF (LCDPR + Protheus)', [
      ['Produtor', d.rotuloProdutor],
      ['Ano-calendário', String(d.ano)],
      ['Títulos em aberto em', `${dia}/${m}/${a}`],
    ])}
    <p class="rel-aviso">${esc(AVISO_PROJECAO)}</p>
    <ul class="rel-premissas">${d.premissas.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
    ${d.avisos.length ? `<ul class="rel-avisos">${d.avisos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${/* Caixa mês a mês (gráfico e tabela) saiu do impresso a pedido da Ananda (07/12/2026: "ficou muito extenso");
       continua na tela das Projeções. */ ''}
    <section class="rel-bloco">
      <h2>IRPF da atividade rural projetado (por CPF)</h2>
      <p class="ajuda">${esc(AVISO_ESTIMATIVA)}</p>
      ${d.irpf.map(blocoIrpfProjetado).join('')}
    </section>
    <section class="rel-bloco">
      <h2>Títulos em atraso</h2>
      <p>${esc(d.resumoAtrasados)}</p>
    </section>
    ${RODAPE}`;
}

export function imprimirProjecao(d: DadosRelatorioProjecao): void {
  imprimir(htmlRelatorioProjecao(d), `projecao-lcdpr-protheus-${d.ano}-${slug(d.rotuloProdutor)}`);
}
