/**
 * Tabela dos AJUSTES DO LIVRO CAIXA APÓS ANÁLISE nos relatórios de Planejamento (Painel e Projeções).
 * Só aparece quando há ajuste para o CPF e o ano: deixa registrado no papel o que mudou na base do
 * IRPF e por quê (trilha para a revisão e para a auditoria). Sem texto explicativo (relatório limpo).
 */
import { valorComSinal, type AjusteLivroCaixa } from '../domain/ajustesCaixa';
import { formatarReais } from '../domain/dinheiro';
import { esc } from '../ui/html';

export function tabelaAjustesRelatorio(lista: readonly AjusteLivroCaixa[]): string {
  if (!lista.length) return '';
  const total = (tipo: AjusteLivroCaixa['tipo']): number => lista.filter((a) => a.tipo === tipo).reduce((s, a) => s + valorComSinal(a), 0);
  return `
    <h3>Ajustes do Livro Caixa após análise</h3>
    <table class="rel-tabela rel-compacta rel-sem-quebra">
      <thead><tr><th>Na</th><th>Motivo</th><th class="num">Valor</th></tr></thead>
      <tbody>
        ${lista.map((a) => `<tr><td>${a.tipo === 'receita' ? 'Receita' : 'Despesa'}</td><td>${esc(a.motivo)}</td><td class="num">${formatarReais(valorComSinal(a))}</td></tr>`).join('')}
        <tr class="linha-total"><td colspan="2">Total na receita / na despesa</td><td class="num">${formatarReais(total('receita'))} / ${formatarReais(total('despesa'))}</td></tr>
      </tbody>
    </table>`;
}
