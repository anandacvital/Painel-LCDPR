/**
 * Quadro "Resultado real x 20% da receita bruta" com TODOS os produtores lado a lado
 * (pedido da Ananda, 07/12/2026: ver os dois cenários juntos, não só a melhor opção).
 * Usado no relatório de Planejamento do Painel e no das Projeções.
 *
 * Cada CPF é calculado separadamente (Lei nº 8.023/1990, art. 13); o total só soma os impostos.
 */
import { formatarReais, type Centavos } from '../domain/dinheiro';

/** Valor sem o "R$" (o cabeçalho avisa): o quadro tem 6 colunas de valores na casa dos milhões. */
const v = (c: Centavos): string => formatarReais(c).replace(/^(-?)R\$\s?/, '$1');
import type { ResultadoIrpf } from '../domain/irpf';
import { esc } from '../ui/html';

export interface LinhaRealX20 {
  nome: string;
  /** Rótulo opcional do cenário (ex.: "com os selecionados"). */
  cenario?: string;
  irpf: ResultadoIrpf;
}

// Curto de propósito: a coluna precisa caber no A4 em pé ao lado de 7 colunas de valores.
const melhor = (r: ResultadoIrpf): string =>
  r.maisVantajosa === 'presumido' ? '20%' : r.maisVantajosa === 'empate' ? 'empate' : 'real';

export function quadroRealX20(linhas: readonly LinhaRealX20[], titulo = 'Resultado real x 20% da receita bruta'): string {
  if (!linhas.length) return '';
  const tot = (f: (r: ResultadoIrpf) => Centavos): Centavos => linhas.reduce((s, l) => s + f(l.irpf), 0);
  const impostoPres = (r: ResultadoIrpf): Centavos => (r.presumido.cabivel ? r.presumido.impostoEstimado : 0);
  const diferenca = (r: ResultadoIrpf): Centavos => (r.presumido.cabivel ? Math.abs(r.real.impostoEstimado - r.presumido.impostoEstimado) : 0);
  const vemDeCenarios = linhas.some((l) => l.cenario);
  return `
    <section class="rel-bloco">
      <h2>${esc(titulo)} <small class="rel-nota">valores em R$</small></h2>
      <table class="rel-tabela rel-compacta rel-sem-quebra rel-real-x-20">
        <thead>
          <tr><th rowspan="2">Produtor</th><th rowspan="2" class="num">Receita bruta</th><th rowspan="2" class="num">Despesas</th>
            <th colspan="2" class="rel-grupo">Resultado real (art. 4º)</th><th colspan="2" class="rel-grupo">20% da receita bruta (art. 5º)</th>
            <th rowspan="2">Melhor</th><th rowspan="2" class="num">Diferença</th></tr>
          <tr><th class="num">Base</th><th class="num">Imposto</th><th class="num">Base</th><th class="num">Imposto</th></tr>
        </thead>
        <tbody>
          ${linhas.map((l) => {
            const r = l.irpf;
            return `<tr>
              <td>${esc(l.nome)}${l.cenario ? `<br><small>${esc(l.cenario)}</small>` : ''}</td>
              <td class="num">${v(r.receitaBruta)}</td><td class="num">${v(r.despesas)}</td>
              <td class="num">${v(r.real.base)}</td><td class="num ${r.maisVantajosa === 'real' ? 'rel-melhor' : ''}">${v(r.real.impostoEstimado)}</td>
              <td class="num">${r.presumido.cabivel ? v(r.presumido.base) : 'não cabe'}</td>
              <td class="num ${r.maisVantajosa === 'presumido' ? 'rel-melhor' : ''}">${r.presumido.cabivel ? v(r.presumido.impostoEstimado) : '—'}</td>
              <td>${melhor(r)}</td><td class="num">${v(diferenca(r))}</td></tr>`;
          }).join('')}
        </tbody>
        ${linhas.length > 1 && !vemDeCenarios ? `<tbody class="linha-total"><tr><td>Total geral (imposto de cada CPF calculado separadamente, art. 13)</td>
          <td class="num">${v(tot((r) => r.receitaBruta))}</td><td class="num">${v(tot((r) => r.despesas))}</td>
          <td></td><td class="num">${v(tot((r) => r.real.impostoEstimado))}</td>
          <td></td><td class="num">${v(tot(impostoPres))}</td>
          <td></td><td class="num">${v(tot(diferenca))}</td></tr></tbody>` : ''}
      </table>
      ${linhas.length > 1 && !vemDeCenarios ? `<p class="rel-conclusao"><strong>Imposto estimado somando a melhor opção de cada CPF: R$ ${v(tot((r) => (r.maisVantajosa === 'presumido' ? r.presumido.impostoEstimado : r.real.impostoEstimado)))}</strong></p>` : ''}
    </section>`;
}

/**
 * Indicador do ponto de equilíbrio em uma linha (rótulo + valor), para tabela: no relatório limpo
 * (pedido da Ananda, 07/12/2026) os números ficam em quadros e não em frases.
 */
export function linhaEquilibrio(irpf: ResultadoIrpf, equilibrio: Centavos): [string, string] {
  if (irpf.resultado <= 0) return ['Antecipar despesas reduz o imposto do ano?', 'não (resultado negativo)'];
  if (equilibrio > 0) return ['Despesa a mais até 31/12 para o resultado real empatar com os 20%', formatarReais(equilibrio)];
  if (irpf.real.base === 0) return ['Antecipar despesas reduz o imposto do ano?', 'não (prejuízo já zera a base)'];
  return ['Redução do imposto a cada R$ 10.000,00 de despesa paga até 31/12', formatarReais(Math.round(1_000_000 * irpf.real.memoria.aliquota))];
}

/** Linhas da memória do imposto para a tabela real x 20% (alíquota, parcela a deduzir, redução). */
export function linhasMemoria(irpf: ResultadoIrpf): string {
  const r = irpf.real.memoria;
  const p = irpf.presumido.cabivel ? irpf.presumido.memoria : null;
  const aliq = (a: number): string => `${(a * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  return `
    <tr><td>Alíquota da tabela</td><td class="num">${aliq(r.aliquota)}</td><td class="num">${p ? aliq(p.aliquota) : '—'}</td></tr>
    <tr><td>(−) Parcela a deduzir da tabela</td><td class="num">${formatarReais(r.deduzir)}</td><td class="num">${p ? formatarReais(p.deduzir) : '—'}</td></tr>
    ${r.reducao || p?.reducao ? `<tr><td>(−) Redução da Lei nº 15.270/2025</td><td class="num">${formatarReais(r.reducao)}</td><td class="num">${p ? formatarReais(p.reducao) : '—'}</td></tr>` : ''}`;
}
