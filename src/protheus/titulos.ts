/**
 * Interpreta a exportação de contas a pagar / a receber do Protheus (aba "Export").
 *
 * Colunas esperadas (encontradas pelo NOME do cabeçalho, em qualquer ordem):
 *   Filial ("0701 - Nome"), Título, Parcela, Tipo, Cod/Loja/NomeFornecedor (pagar) ou
 *   Cod/Loja/NomeCliente (receber), Original (natureza, só no pagar), Histórico,
 *   Data Vencimento, Valor Original, Saldo, IND.
 * No fim vêm uma linha "Total" e uma linha "Filtros aplicados: ..."; não são títulos.
 *
 * Também lê a exportação feita DIRETO no Protheus (07/12/2026, "Listagem do Browse"), que a Ananda
 * considera mais atualizada: título na 1ª linha, cabeçalho na 2ª, colunas Filial ("0701-Nome"),
 * No. Titulo, Parcela, Tipo, Fornecedor|Cliente, Loja, Nome Fornece|Nome Cliente, Vencimento,
 * Vencto Real, Vlr.Titulo, Saldo, Natureza (só o CÓDIGO, nos dois lados), Historico. Sem "Total".
 * Nesse formato o vencimento usado é o "Vencto Real" (data em que o banco efetivamente paga/recebe).
 *
 * Regras de negócio (por quê):
 * - O lado (pagar/receber) sai do cabeçalho do participante: "NomeFornecedor" ou "NomeCliente".
 * - Tipo "PR" = título PROVISÓRIO no Protheus (previsão, ainda sem documento): fica separado
 *   dos títulos confirmados para a pessoa escolher se entra na projeção.
 * - Tipos PA/RA (adiantamentos) e NCC/NDF (créditos) e os terminados em "-" (abatimentos)
 *   NÃO são pagamentos/recebimentos futuros: o dinheiro já saiu/entrou ou o valor será
 *   compensado com outro título. Contá-los duplicaria o caixa, então ficam fora (com aviso).
 * - Valores convertidos para centavos inteiros (ver domain/dinheiro.ts).
 */
import type { Centavos } from '../domain/dinheiro';
import { gruposDaNatureza, type CadastroNaturezas } from './naturezas';
import { serialParaIso, type Celula } from './xlsx';

export type LadoTitulo = 'pagar' | 'receber';

/** Como o título entra na projeção. */
export type SituacaoTitulo = 'confirmado' | 'provisao' | 'compensacao';

export interface NaturezaProtheus {
  /** Código da natureza financeira (ex.: "303002"); vazio se a natureza não tiver código. */
  codigo: string;
  /**
   * Texto da natureza (ex.: "303002 - DESPESA - COMBUSTIVEIS"). Na exportação direta do Protheus
   * vem só o código; com o cadastro de naturezas carregado, ganha a descrição (`aplicarCadastro`).
   */
  descricao: string;
  /** Grupos da árvore acima da natureza (ex.: "DESPESAS › DESPESAS COM FROTAS"), do cadastro. */
  grupos?: string;
  /** Marcação "Gera LCDPR ?" do cadastro do Protheus (conferência), se o cadastro foi carregado. */
  geraLcdpr?: boolean | null;
}

export interface TituloProtheus {
  lado: LadoTitulo;
  /** Código da filial com 4 dígitos (ex.: "0701"). */
  filial: string;
  nomeFilial: string;
  /** Dois primeiros dígitos da filial: identificam o produtor (de-para feito pela pessoa). */
  prefixo: string;
  titulo: string;
  parcela: string;
  tipo: string;
  situacao: SituacaoTitulo;
  participante: string;
  natureza: NaturezaProtheus | null;
  historico: string;
  /** Vencimento em "AAAA-MM-DD". */
  vencimento: string;
  valorOriginal: Centavos;
  saldo: Centavos;
  /** Linha na planilha (1 = cabeçalho), para a pessoa achar o título. */
  linha: number;
}

export interface ExportacaoProtheus {
  lado: LadoTitulo;
  titulos: TituloProtheus[];
  /** Texto "Filtros aplicados" do rodapé, se houver (ex.: período de vencimento). */
  filtros: string | null;
  /** Problemas que não impedem a leitura (linha ilegível, total que não bate...). */
  avisos: string[];
}

export class ErroExportacao extends Error {}

const TIPOS_COMPENSACAO = new Set(['PA', 'RA', 'NCC', 'NDF']);

/** Tira acentos, espaços e caixa para comparar nomes de coluna ("Data Vencimento" = "datavencimento"). */
function chave(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Transforma as linhas da planilha em títulos. Lança `ErroExportacao` se faltar coluna essencial. */
export function interpretarExportacao(todas: Celula[][]): ExportacaoProtheus {
  // O cabeçalho é a primeira linha (entre as 10 primeiras) que tem "Filial" e "Saldo":
  // na exportação do BI é a 1ª; na "Listagem do Browse" do Protheus vem depois do título.
  const iCab = Math.max(0, todas.slice(0, 10).findIndex((l) => {
    const c = l.map((x) => chave(String(x ?? '')));
    return c.includes('filial') && c.includes('saldo');
  }));
  const linhas = todas.slice(iCab);
  const deslocamento = iCab; // para o número da linha continuar o da planilha
  const cabecalho = (linhas[0] ?? []).map((c) => chave(String(c ?? '')));
  const col = (...nomes: string[]): number => cabecalho.findIndex((c) => nomes.includes(c));
  /** Primeiro nome da lista que existir (ordem = preferência). */
  const colPreferida = (...nomes: string[]): number => {
    for (const n of nomes) {
      const i = cabecalho.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };

  // Participante: BI = uma coluna "Cod/Loja/NomeFornecedor"; Protheus direto = código, loja e nome separados.
  const iParticipante = cabecalho.findIndex((c) => c.startsWith('codlojanome'));
  const iNomeForn = col('nomefornece', 'nomefornecedor');
  const iNomeCli = col('nomecliente');
  const nomeParticipante = iParticipante >= 0 ? cabecalho[iParticipante]! : '';
  const lado: LadoTitulo | null = nomeParticipante.includes('fornecedor') || iNomeForn >= 0
    ? 'pagar'
    : nomeParticipante.includes('cliente') || iNomeCli >= 0
      ? 'receber'
      : null;
  const iCodigo = lado === 'pagar' ? col('fornecedor') : col('cliente');
  const iLoja = col('loja');
  const iNome = lado === 'pagar' ? iNomeForn : iNomeCli;

  const indices = {
    filial: col('filial'),
    titulo: col('titulo', 'notitulo'),
    parcela: col('parcela'),
    tipo: col('tipo'),
    natureza: col('original', 'natureza'),
    historico: col('historico'),
    vencimento: colPreferida('venctoreal', 'datavencimento', 'vencimento', 'vencto', 'vencreal'),
    valorOriginal: col('valororiginal', 'vlrtitulo'),
    saldo: col('saldo'),
  };
  const faltando = [
    indices.filial < 0 && 'Filial',
    indices.titulo < 0 && 'Título',
    indices.vencimento < 0 && 'Data Vencimento',
    indices.saldo < 0 && 'Saldo',
    lado === null && 'Cod/Loja/NomeFornecedor ou Nome Fornece / Nome Cliente',
  ].filter(Boolean);
  if (faltando.length > 0 || lado === null) {
    throw new ErroExportacao(
      `A planilha não parece uma exportação de contas a pagar/receber do Protheus. Coluna(s) não encontrada(s): ${faltando.join(', ')}.`,
    );
  }

  const titulos: TituloProtheus[] = [];
  const avisos: string[] = [];
  let filtros: string | null = null;
  let totalInformado: Centavos | null = null;

  for (let i = 1; i < linhas.length; i++) {
    const l = linhas[i] ?? [];
    const texto = (idx: number): string => (idx >= 0 ? String(l[idx] ?? '').trim() : '');
    const primeiro = texto(0);
    if (/^filtros aplicados/i.test(primeiro)) {
      filtros = primeiro.replace(/^filtros aplicados:?\s*/i, '').trim() || null;
      continue;
    }
    if (/^total$/i.test(primeiro)) {
      totalInformado = lerValor(l[indices.saldo] ?? null);
      continue;
    }
    if (!texto(indices.titulo) && !texto(indices.filial)) continue; // linha em branco

    const filialTexto = texto(indices.filial);
    const filial = /^\s*(\d+)/.exec(filialTexto)?.[1] ?? '';
    const vencimento = lerData(l[indices.vencimento] ?? null);
    const saldo = lerValor(l[indices.saldo] ?? null);
    if (!filial || !vencimento || saldo === null) {
      avisos.push(`Linha ${i + 1 + deslocamento}: ignorada (filial, vencimento ou saldo ilegível).`);
      continue;
    }
    const tipo = texto(indices.tipo).toUpperCase();
    const naturezaTexto = texto(indices.natureza);

    titulos.push({
      lado,
      filial,
      nomeFilial: filialTexto.replace(/^\s*\d+\s*-?\s*/, ''),
      prefixo: filial.slice(0, 2),
      titulo: texto(indices.titulo),
      parcela: texto(indices.parcela),
      tipo,
      situacao: TIPOS_COMPENSACAO.has(tipo) || tipo.endsWith('-') ? 'compensacao' : tipo === 'PR' ? 'provisao' : 'confirmado',
      participante: iParticipante >= 0 ? texto(iParticipante) : [texto(iCodigo), texto(iLoja), texto(iNome)].join('/'),
      // "303002 - DESPESA - COMBUSTIVEIS" (BI) ou só "303002" (Protheus direto): o código é o número do começo.
      natureza: naturezaTexto
        ? { codigo: codigoNatureza(naturezaTexto), descricao: naturezaTexto }
        : null,
      historico: texto(indices.historico),
      vencimento,
      valorOriginal: lerValor(l[indices.valorOriginal] ?? null) ?? saldo,
      saldo,
      linha: i + 1 + deslocamento,
    });
  }

  // Conferência: a soma dos saldos deve bater com a linha "Total" da própria planilha.
  if (totalInformado !== null) {
    const soma = titulos.reduce((s, t) => s + t.saldo, 0);
    if (Math.abs(soma - totalInformado) > titulos.length) {
      avisos.push('A soma dos saldos lidos não bate com a linha "Total" da planilha: confira se a exportação veio completa.');
    }
  }
  return { lado, titulos, filtros, avisos };
}

/**
 * Código da natureza: o número do começo ("303002 - DESPESA - ..."), ou a célula inteira quando ela
 * é só um código (o Protheus também tem códigos com letras, como "APLICACAO").
 */
export function codigoNatureza(texto: string): string {
  const t = texto.trim();
  return /^(\d+)(?:\s*-|$)/.exec(t)?.[1] ?? (/^[A-Za-z0-9_.]+$/.test(t) ? t : '');
}

/** Número (1692.96) ou texto brasileiro ("1.692,96") → centavos. */
export function lerValor(celula: Celula): Centavos | null {
  if (typeof celula === 'number') return Number.isFinite(celula) ? Math.round(celula * 100) : null;
  const t = String(celula ?? '').trim().replace(/^R\$\s*/, '');
  if (!t) return null;
  const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  const n = Number(normal);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/** Número de série do Excel, "DD/MM/AAAA" ou "AAAA-MM-DD" → "AAAA-MM-DD". */
export function lerData(celula: Celula): string | null {
  if (typeof celula === 'number') return celula > 0 ? serialParaIso(celula) : null;
  const t = String(celula ?? '').trim();
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(t);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

/**
 * Completa a natureza dos títulos com o cadastro (descrição, grupos e "Gera LCDPR ?").
 * Devolve novos títulos (os originais ficam como vieram), para poder carregar o cadastro
 * antes ou depois das planilhas de títulos.
 */
export function aplicarCadastro(titulos: readonly TituloProtheus[], cadastro: CadastroNaturezas | null): TituloProtheus[] {
  return titulos.map((t) => {
    if (!t.natureza?.codigo) return t;
    const item = cadastro?.itens[t.natureza.codigo];
    if (!item) return t;
    return {
      ...t,
      natureza: {
        codigo: item.codigo,
        descricao: `${item.codigo} - ${item.descricao}`,
        grupos: gruposDaNatureza(item.codigo, cadastro!).map((g) => g.descricao).join(' › '),
        geraLcdpr: item.geraLcdpr,
      },
    };
  });
}
