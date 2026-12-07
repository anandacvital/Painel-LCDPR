/**
 * Utilitários de HTML.
 *
 * `esc` é OBRIGATÓRIO para qualquer texto que venha do TXT (nomes, históricos):
 * impede que um conteúdo malicioso no arquivo vire código na página.
 */
import { iconeInfo } from './icones';

export function esc(valor: unknown): string {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Baixa um texto como arquivo, gerado no próprio navegador (nada é enviado). */
export function baixarArquivo(nome: string, conteudo: string, tipo = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const numeroBR = (n: number): string => n.toLocaleString('pt-BR');

/**
 * Visual mais limpo (pedido da Ananda, 07/12/2026): textos explicativos longos ficam RECOLHIDOS
 * atrás de um "Saiba mais" e só abrem com um clique. Vale para as notas de ajuda (`p.ajuda`),
 * as observações (`p.nota-ano-civil`) e as dicas da projeção. Alertas e números continuam à vista.
 *
 * Roda sobre o que já está na tela (o app chama a cada redesenho). Não mexe na área de impressão
 * (os relatórios continuam com o texto aberto) nem em textos curtos.
 */
const ROTULO_EXPLICACAO: readonly [string, string][] = [
  ['p.nota-ano-civil', 'Observação'],
  ['ul.dicas-projecao', 'Dicas para decidir'],
  ['p.ajuda', 'Saiba mais'],
];

export function recolherExplicacoes(raiz: ParentNode): void {
  for (const [seletor, rotulo] of ROTULO_EXPLICACAO) {
    raiz.querySelectorAll<HTMLElement>(seletor).forEach((el) => {
      if (el.closest('details.explicacao, summary, label, .painel-impresso, .relatorio, #area-impressao, [data-sem-recolher]')) return;
      if ((el.textContent ?? '').trim().length < 70) return;
      const d = document.createElement('details');
      d.className = 'explicacao';
      d.innerHTML = `<summary>${iconeInfo}<span>${rotulo}</span></summary>`;
      el.replaceWith(d);
      d.appendChild(el);
    });
  }
}
