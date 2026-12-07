/**
 * Lê o CADASTRO DE NATUREZAS exportado do Protheus ("Listagem do Browse" da rotina de naturezas).
 *
 * Por que existe: a exportação de títulos feita direto no Protheus traz só o CÓDIGO da natureza
 * ("602007"). Sem o cadastro o painel não sabe o que é cada código. Com ele, cada título ganha a
 * descrição ("DESPESA - EMPRESTIMOS E FINANCIAMENTOS") e o caminho na árvore (6 → 602 → 602007),
 * que alimentam o de-para sugerido (ver domain/deparaNaturezas.ts).
 *
 * Formato: algumas linhas de cabeçalho do relatório (Dt.Ref, Hora, Emissão), depois uma linha com
 * "Codigo" e "Descricao". O cabeçalho se REPETE a cada página impressa: essas linhas são puladas.
 * Colunas usadas (pelo nome): Codigo, Descricao, Tipo Naturez (Sintetico = grupo), Uso Natureza
 * e "Gera LCDPR ?" (marcação do próprio Protheus, mostrada só como conferência).
 *
 * O cadastro fica só na memória da página (não é gravado), como os títulos.
 */
import type { Celula } from './xlsx';

export interface ItemNatureza {
  codigo: string;
  descricao: string;
  /** Natureza sintética = grupo da árvore (não recebe título). */
  sintetica: boolean;
  /** "Contas a pagar", "Contas a receber", "Livre"... como veio do Protheus. */
  uso: string;
  /** Marcação "Gera LCDPR ?" do Protheus: true = Sim, false = Não, null = em branco. */
  geraLcdpr: boolean | null;
}

export interface CadastroNaturezas {
  /** Código → natureza. Objeto simples para passar do Web Worker para a tela. */
  itens: Record<string, ItemNatureza>;
  avisos: string[];
}

const chave = (t: string): string =>
  t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const ehCabecalho = (l: readonly Celula[]): boolean => {
  const c = l.map((x) => chave(String(x ?? '')));
  return c.includes('codigo') && c.includes('descricao') && !c.includes('saldo');
};

/** A planilha é um cadastro de naturezas (e não uma exportação de títulos)? */
export function ehCadastroNaturezas(todas: readonly Celula[][]): boolean {
  return todas.slice(0, 15).some(ehCabecalho);
}

export function interpretarCadastroNaturezas(todas: readonly Celula[][]): CadastroNaturezas {
  const iCab = todas.findIndex(ehCabecalho);
  if (iCab < 0) throw new Error('A planilha não parece o cadastro de naturezas do Protheus (faltam as colunas Codigo e Descricao).');
  const cab = (todas[iCab] ?? []).map((x) => chave(String(x ?? '')));
  const col = (n: string): number => cab.indexOf(n);
  const i = { codigo: col('codigo'), descricao: col('descricao'), tipo: col('tiponaturez'), uso: col('usonatureza'), lcdpr: col('geralcdpr') };
  const itens: Record<string, ItemNatureza> = {};
  for (const l of todas.slice(iCab + 1)) {
    if (ehCabecalho(l)) continue; // cabeçalho repetido da página seguinte
    const codigo = String(l[i.codigo] ?? '').trim();
    const descricao = String(l[i.descricao] ?? '').trim();
    if (!codigo || !descricao) continue; // linhas "Dt.Ref", "Hora", "Emissão" e em branco
    const lcdpr = i.lcdpr >= 0 ? chave(String(l[i.lcdpr] ?? '')) : '';
    itens[codigo] = {
      codigo,
      descricao,
      sintetica: i.tipo >= 0 && chave(String(l[i.tipo] ?? '')).startsWith('sint'),
      uso: i.uso >= 0 ? String(l[i.uso] ?? '').trim() : '',
      geraLcdpr: lcdpr === 'sim' ? true : lcdpr === 'nao' ? false : null,
    };
  }
  const avisos = Object.keys(itens).length ? [] : ['O cadastro de naturezas veio sem nenhuma natureza.'];
  return { itens, avisos };
}

/**
 * Grupos acima da natureza, do mais geral ao mais próximo: "602007" → ["6", "602"].
 * O pai é o maior começo do código que exista no cadastro (a árvore do Protheus é por prefixo).
 */
export function gruposDaNatureza(codigo: string, cadastro: CadastroNaturezas): ItemNatureza[] {
  const grupos: ItemNatureza[] = [];
  for (let n = 1; n < codigo.length; n++) {
    const g = cadastro.itens[codigo.slice(0, n)];
    if (g) grupos.push(g);
  }
  return grupos;
}
