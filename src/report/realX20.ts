/**
 * Quadro "Resultado real x 20% da receita bruta" com TODOS os produtores lado a lado
 * (pedido da Ananda, 07/12/2026: ver os dois cenários juntos, não só a melhor opção).
 * Usado no relatório de Planejamento do Painel e no das Projeções.
 *
 * Cada CPF é calculado separadamente (Lei nº 8.023/1990, art. 13); o total só soma os impostos.
 */
import { formatarReais, type Centavos } from '../domain/dinheiro';
import type { ResultadoIrpf } from '../domain/irpf';
import { esc } from '../ui/html';

export interface LinhaRealX20 {
  nome: string;
  /** Rótulo opcional do cenário (ex.: "com os selecionados"). */
  cenario?: string;
  irpf: ResultadoIrpf;
}

const melhor = (r: ResultadoIrpf): string =>
  r.maisVantajosa === 'presumido' ? '20% da receita' : r.maisVantajosa === 'empate' ? 'empate' : 'resultado real';

export function quadroRealX20(linhas: readonly LinhaRealX20[], titulo = 'Resultado real x 20% da receita bruta'): string {
  if (!linhas.length) return '';
  const tot = (f: (r: ResultadoIrpf) => Centavos): Centavos => linhas.reduce((s, l) => s + f(l.irpf), 0);
  const impostoPres = (r: ResultadoIrpf): Centavos => (r.presumido.cabivel ? r.presumido.impostoEstimado : 0);
  const diferenca = (r: ResultadoIrpf): Centavos => (r.presumido.cabivel ? Math.abs(r.real.impostoEstimado - r.presumido.impostoEstimado) : 0);
  const vemDeCenarios = linhas.some((l) => l.cenario);
  return `
    <section class="rel-bloco">
      <h2>${esc(titulo)}</h2>
      <table class="rel-tabela rel-compacta rel-sem-quebra rel-real-x-20">
        <thead>
          <tr><th rowspan="2">Produtor</th><th rowspan="2" class="num">Receita bruta</th><th rowspan="2" class="num">Despesas</th>
            <th colspan="2" class="rel-grupo">Resultado real (art. 4º)</th><th colspan="2" class="rel-grupo">20% da receita bruta (art. 5º)</th>
            <th rowspan="2">Melhor opção</th><th rowspan="2" class="num">Diferença</th></tr>
          <tr><th class="num">Base</th><th class="num">Imposto</th><th class="num">Base</th><th class="num">Imposto</th></tr>
        </thead>
        <tbody>
          ${linhas.map((l) => {
            const r = l.irpf;
            return `<tr>
              <td>${esc(l.nome)}${l.cenario ? `<br><small>${esc(l.cenario)}</small>` : ''}</td>
              <td class="num">${formatarReais(r.receitaBruta)}</td><td class="num">${formatarReais(r.despesas)}</td>
              <td class="num">${formatarReais(r.real.base)}</td><td class="num ${r.maisVantajosa === 'real' ? 'rel-melhor' : ''}">${formatarReais(r.real.impostoEstimado)}</td>
              <td class="num">${r.presumido.cabivel ? formatarReais(r.presumido.base) : 'não cabe'}</td>
              <td class="num ${r.maisVantajosa === 'presumido' ? 'rel-melhor' : ''}">${r.presumido.cabivel ? formatarReais(r.presumido.impostoEstimado) : '—'}</td>
              <td>${melhor(r)}</td><td class="num">${formatarReais(diferenca(r))}</td></tr>`;
          }).join('')}
        </tbody>
        ${linhas.length > 1 && !vemDeCenarios ? `<tbody class="linha-total"><tr><td colspan="3">Total (cada CPF calculado separadamente, art. 13)</td>
          <td></td><td class="num">${formatarReais(tot((r) => r.real.impostoEstimado))}</td>
          <td></td><td class="num">${formatarReais(tot(impostoPres))}</td>
          <td colspan="2" class="num">melhor de cada CPF: ${formatarReais(tot((r) => (r.maisVantajosa === 'presumido' ? r.presumido.impostoEstimado : r.real.impostoEstimado)))}</td></tr></tbody>` : ''}
      </table>
      <p class="rel-nota">Em destaque, o menor imposto de cada linha. A opção pelos 20% só existe com resultado positivo e faz perder o prejuízo acumulado (Lei nº 8.023/1990, art. 5º e art. 16, parágrafo único).</p>
    </section>`;
}
