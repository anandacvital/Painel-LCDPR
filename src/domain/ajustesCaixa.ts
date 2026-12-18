/**
 * AJUSTES DO LIVRO CAIXA APÓS ANÁLISE (pedido da Ananda, 18/12/2026).
 *
 * Depois de analisar o Livro Caixa em detalhe, a contadora encontra valores que
 * precisam entrar ou sair da base do IRPF, por exemplo:
 * - receita de arrendamento ou venda de imobilizado lançada como receita rural
 *   (IN SRF nº 83/2001, art. 4º, V; art. 5º, § 2º, III; art. 9º, § 2º) → DIMINUIR receita;
 * - despesa paga e não lançada no LCDPR → AUMENTAR despesa;
 * - despesa pessoal ou sem documento → DIMINUIR despesa;
 * - lançamento em duplicidade → DIMINUIR receita ou despesa.
 *
 * Os ajustes são uma SIMULAÇÃO: entram no Planejamento IRPF (Painel) e no IRPF projetado
 * (Projeções), mas nunca alteram o TXT, os relatórios do Livro Caixa nem a ficha da DIRPF,
 * que mostram o que está escriturado. Se o ajuste for definitivo, o caminho é corrigir
 * o LCDPR (retificar) e carregar o arquivo novo.
 *
 * Cada ajuste é de UM produtor (CPF) e UM ano-calendário, porque o IRPF é de cada pessoa
 * (Lei nº 8.023/1990, art. 13). Funções puras (sem tela nem armazenamento), para testar.
 */
import type { Centavos } from './dinheiro';

export type TipoAjuste = 'receita' | 'despesa';
export type SentidoAjuste = 'aumentar' | 'diminuir';

export interface AjusteLivroCaixa {
  id: string;
  cpf: string;
  ano: number;
  tipo: TipoAjuste;
  sentido: SentidoAjuste;
  /** Sempre positivo: o sentido diz se soma ou subtrai. */
  valor: Centavos;
  /** Por que o valor muda (o que a análise encontrou). Vai para a tela e para o relatório. */
  motivo: string;
}

/** Efeito somado dos ajustes de um CPF num ano (com sinal: positivo aumenta, negativo diminui). */
export interface EfeitoAjustes {
  lista: AjusteLivroCaixa[];
  receitas: Centavos;
  despesas: Centavos;
}

/** Sugestões de motivo (a pessoa pode escrever outro). Genéricas: nada do cadastro da empresa. */
export const MOTIVOS_SUGERIDOS: readonly { texto: string; tipo: TipoAjuste; sentido: SentidoAjuste }[] = [
  { texto: 'Arrendamento ou aluguel lançado como receita rural', tipo: 'receita', sentido: 'diminuir' },
  { texto: 'Venda de imobilizado ou terra nua (ganho de capital)', tipo: 'receita', sentido: 'diminuir' },
  { texto: 'Receita lançada em duplicidade', tipo: 'receita', sentido: 'diminuir' },
  { texto: 'Receita recebida e não lançada no Livro Caixa', tipo: 'receita', sentido: 'aumentar' },
  { texto: 'Despesa paga e não lançada no Livro Caixa', tipo: 'despesa', sentido: 'aumentar' },
  { texto: 'Despesa pessoal ou não ligada à atividade rural', tipo: 'despesa', sentido: 'diminuir' },
  { texto: 'Despesa sem documento em nome do produtor', tipo: 'despesa', sentido: 'diminuir' },
  { texto: 'Despesa lançada em duplicidade', tipo: 'despesa', sentido: 'diminuir' },
];

/** Valor com sinal: + quando aumenta, − quando diminui. */
export const valorComSinal = (a: AjusteLivroCaixa): Centavos => (a.sentido === 'aumentar' ? a.valor : -a.valor);

/** Ajustes de um CPF num ano e o efeito somado em receitas e despesas. */
export function efeitoAjustes(ajustes: readonly AjusteLivroCaixa[] | undefined, cpf: string, ano: number): EfeitoAjustes {
  const lista = (ajustes ?? []).filter((a) => a.cpf === cpf && a.ano === ano && a.valor > 0);
  let receitas = 0;
  let despesas = 0;
  for (const a of lista) {
    if (a.tipo === 'receita') receitas += valorComSinal(a);
    else despesas += valorComSinal(a);
  }
  return { lista, receitas, despesas };
}

/**
 * Aplica o efeito a uma receita e despesa. Nenhuma das duas fica negativa: diminuir mais do que
 * existe zera o valor e `limitado` avisa a tela (provável erro de digitação).
 */
export function aplicarAjustes(
  base: { receitaBruta: Centavos; despesas: Centavos },
  ef: Pick<EfeitoAjustes, 'receitas' | 'despesas'>,
): { receitaBruta: Centavos; despesas: Centavos; limitado: boolean } {
  const receitaBruta = base.receitaBruta + ef.receitas;
  const despesas = base.despesas + ef.despesas;
  return {
    receitaBruta: Math.max(0, receitaBruta),
    despesas: Math.max(0, despesas),
    limitado: receitaBruta < 0 || despesas < 0,
  };
}

/** Identificador simples e único o bastante para os ajustes de uma pessoa. */
export function novoIdAjuste(): string {
  return `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** Confere um ajuste lido do navegador (versões antigas ou dados corrompidos ficam de fora). */
export function ajusteValido(x: unknown): x is AjusteLivroCaixa {
  const a = x as Partial<AjusteLivroCaixa> | null;
  return (
    !!a &&
    typeof a.id === 'string' &&
    typeof a.cpf === 'string' &&
    Number.isInteger(a.ano) &&
    (a.tipo === 'receita' || a.tipo === 'despesa') &&
    (a.sentido === 'aumentar' || a.sentido === 'diminuir') &&
    Number.isInteger(a.valor) &&
    (a.valor ?? 0) > 0 &&
    typeof a.motivo === 'string'
  );
}
