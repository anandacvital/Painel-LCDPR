/**
 * DE-PARA SUGERIDO das naturezas financeiras do Protheus para a projeção do LCDPR.
 *
 * Cada natureza vai para "resultado" (receita rural, se for do contas a receber; despesa rural,
 * se for do contas a pagar) ou "fora" (só caixa: não é receita nem despesa da atividade rural).
 * É uma SUGESTÃO por palavras da descrição e dos grupos do cadastro; a pessoa confirma ou troca
 * na tela, e a escolha dela sempre vence. As regras usam termos contábeis genéricos: nada do
 * plano de naturezas de uma empresa específica fica no código (o repositório é público).
 *
 * "duvidosa" = a lei depende de um fato que o cadastro não mostra (ex.: arrendamento x parceria,
 * bem usado ou não na atividade). Essas aparecem primeiro na tela, para a pessoa decidir.
 *
 * Base legal (Lei nº 8.023/1990 e IN SRF nº 83/2001, conferida no texto em 07/12/2026):
 * - Regime de caixa e investimento como despesa: Lei 8.023, art. 4º; IN 83, art. 8º.
 * - Terra nua: aquisição não é investimento (IN 83, art. 9º) e a venda não é receita rural,
 *   é ganho de capital (art. 9º, § 2º).
 * - Não é atividade rural: comercializar produtos de terceiros (IN 83, art. 4º, II) e aluguel ou
 *   arrendamento de máquinas, equipamentos e pastagens (art. 4º, V).
 */
import type { LadoTitulo, NaturezaProtheus } from '../protheus/titulos';

export type ClasseNatureza = 'resultado' | 'fora';

export interface SugestaoNatureza {
  classe: ClasseNatureza;
  /** Por que o painel sugeriu assim (mostrado na tela). */
  motivo: string;
  duvidosa: boolean;
}

interface Regra {
  /** Só vale para um lado (undefined = os dois). */
  lado?: LadoTitulo;
  padrao: RegExp;
  classe: ClasseNatureza;
  duvidosa: boolean;
  motivo: string;
}

/** Em ordem: a primeira regra que bate vence. */
const REGRAS: readonly Regra[] = [
  { lado: 'pagar', padrao: /\bJUROS\b|ENCARGO|\bIOF\b|TARIFA/, classe: 'resultado', duvidosa: false,
    motivo: 'Juros e encargos de financiamento da atividade são despesa de custeio (Lei nº 8.023/1990, art. 4º).' },
  { lado: 'pagar', padrao: /TERRA NUA|\bVTN\b/, classe: 'fora', duvidosa: false,
    motivo: 'Aquisição de terra nua não é investimento da atividade rural (IN SRF nº 83/2001, art. 9º).' },
  { lado: 'receber', padrao: /TERRA NUA|\bVTN\b|VENDA DE (IMOVEL|TERRA|FAZENDA)/, classe: 'fora', duvidosa: false,
    motivo: 'Venda de terra nua não é receita rural: é ganho de capital (IN SRF nº 83/2001, art. 9º, § 2º).' },
  { padrao: /CONSORCIO/, classe: 'fora', duvidosa: true,
    motivo: 'Parcela de consórcio: só vira investimento rural quando o bem for adquirido e usado na atividade. Conferir.' },
  { padrao: /EMPRESTIM|FINANCIAMENT|FINANC\b|MUTUO/, classe: 'fora', duvidosa: false,
    motivo: 'Principal de empréstimo ou financiamento: movimenta o caixa, mas não é receita nem despesa.' },
  { padrao: /APLICAC|RESGATE/, classe: 'fora', duvidosa: false,
    motivo: 'Aplicação ou resgate financeiro: só caixa. O rendimento é tributado fora da atividade rural.' },
  { padrao: /PARTICULAR|RETIRADA|DISTRIBUICAO DE LUCRO|INTEGRALIZAC|PRO.?LABORE/, classe: 'fora', duvidosa: false,
    motivo: 'Retirada ou gasto particular do produtor: não é despesa da atividade rural.' },
  { padrao: /TRANSITORI|ADIANTAMENTO|\((PA|RA)\)|TRANSFERENCIA/, classe: 'fora', duvidosa: false,
    motivo: 'Conta transitória ou adiantamento: o valor vira receita/despesa no título definitivo.' },
  { lado: 'receber', padrao: /ARRENDAMENTO|ALUGUE|LOCACAO/, classe: 'fora', duvidosa: true,
    motivo: 'Arrendamento ou aluguel recebido não é atividade rural (IN SRF nº 83/2001, art. 4º, V). Se o contrato for de PARCERIA (partilha de riscos), é rural. Conferir o contrato.' },
  { lado: 'receber', padrao: /COMODATO/, classe: 'fora', duvidosa: true,
    motivo: 'Comodato é empréstimo gratuito: em regra não gera receita rural. Conferir o que está sendo recebido.' },
  { lado: 'receber', padrao: /REEMBOLSO|DEVOLUC|ESTORNO|RESSARCIMENTO/, classe: 'fora', duvidosa: true,
    motivo: 'Reembolso ou devolução: recupera uma despesa (reduz a despesa no LCDPR), não é receita nova. Conferir.' },
  { lado: 'receber', padrao: /MERCADORIA|REVENDA/, classe: 'resultado', duvidosa: true,
    motivo: 'Venda de mercadoria de terceiros não é atividade rural (IN SRF nº 83/2001, art. 4º, II). Rural só se for produção própria.' },
  { lado: 'receber', padrao: /IMOBILIZADO|MAQUINA|VEICULO|EQUIPAMENTO/, classe: 'resultado', duvidosa: true,
    motivo: 'Venda de bem do imobilizado só é receita rural se o bem era usado exclusivamente na atividade (IN SRF nº 83/2001, art. 5º, § 2º, III).' },
  { lado: 'receber', padrao: /DIVERSA|OUTRAS|OUTROS/, classe: 'resultado', duvidosa: true,
    motivo: 'Natureza genérica: conferir o que é antes de tratar como receita rural.' },
  { lado: 'pagar', padrao: /SOCIO|RESIDEN|\bAPTO\b|APARTAMENTO/, classe: 'fora', duvidosa: true,
    motivo: 'Despesa de sócio ou de imóvel residencial: só é despesa rural se for da atividade. Conferir.' },
  { lado: 'pagar', padrao: /AERONAVE|EMBARCAC|HELICOPTERO/, classe: 'fora', duvidosa: true,
    motivo: 'Bem de uso possivelmente pessoal: só é investimento rural se for usado na atividade (IN SRF nº 83/2001, art. 8º). Fica fora até a confirmação do uso.' },
  { lado: 'pagar', padrao: /MERCADORIA|REVENDA/, classe: 'resultado', duvidosa: true,
    motivo: 'Compra para revenda: comercializar produtos de terceiros não é atividade rural (IN SRF nº 83/2001, art. 4º, II).' },
  // Coerência com o receber: se o arrendamento recebido fica fora do resultado, o repasse dele também.
  { lado: 'pagar', padrao: /REPASSE.*ARRENDAMENTO|ARRENDAMENTO.*REPASSE/, classe: 'fora', duvidosa: true,
    motivo: 'Repasse de arrendamento recebido: acompanha a receita de arrendamento, que fica fora da atividade rural (IN SRF nº 83/2001, art. 4º, V). Se o contrato for de parceria, os dois voltam para o resultado.' },
  { lado: 'pagar', padrao: /REPASSE/, classe: 'resultado', duvidosa: true,
    motivo: 'Repasse a terceiros: se for a parte de outra pessoa numa receita recebida, não é despesa do produtor. Conferir.' },
  { lado: 'pagar', padrao: /CONSTRUC|REFORMA/, classe: 'fora', duvidosa: true,
    motivo: 'Construção ou reforma só é investimento rural se for benfeitoria no imóvel rural (IN SRF nº 83/2001, art. 8º). Fica fora até confirmar onde é a obra.' },
];

const normalizar = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/** Classe sugerida para a natureza (antes da escolha da pessoa). */
export function sugerirNatureza(lado: LadoTitulo, n: NaturezaProtheus | null): SugestaoNatureza {
  const padraoLado: SugestaoNatureza = lado === 'receber'
    ? { classe: 'resultado', duvidosa: false, motivo: 'Receita da atividade rural.' }
    : { classe: 'resultado', duvidosa: false, motivo: 'Despesa de custeio ou investimento da atividade rural (Lei nº 8.023/1990, art. 4º).' };
  if (!n) return padraoLado;
  const regras = REGRAS.filter((r) => !r.lado || r.lado === lado);
  // Primeiro a descrição da própria natureza; só se nada bater, os grupos acima dela
  // (ex.: "FAZENDA SEDE" dentro do grupo "DESPESAS DOS SOCIOS").
  for (const texto of [n.descricao, n.grupos ?? '']) {
    const t = normalizar(texto);
    if (!t) continue;
    const r = regras.find((x) => x.padrao.test(t));
    if (r) return { classe: r.classe, duvidosa: r.duvidosa, motivo: r.motivo };
  }
  // Só o código, sem o cadastro de naturezas: não há o que ler.
  if (/^\s*[\w.]+\s*$/.test(n.descricao) && !n.grupos) {
    return { ...padraoLado, motivo: `${padraoLado.motivo} Sem descrição: carregue o cadastro de naturezas para a sugestão completa.` };
  }
  return padraoLado;
}

/** Chave da natureza na configuração: o código (o texto muda entre BI e Protheus direto). */
export const chaveNatureza = (n: NaturezaProtheus): string => n.codigo || n.descricao;
