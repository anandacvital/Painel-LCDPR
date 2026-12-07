/**
 * Interpreta a exportação de contas a pagar / a receber do Protheus (aba "Export").
 *
 * Colunas esperadas (encontradas pelo NOME do cabeçalho, em qualquer ordem):
 *   Filial ("0701 - Nome"), Título, Parcela, Tipo, Cod/Loja/NomeFornecedor (pagar) ou
 *   Cod/Loja/NomeCliente (receber), Original (natureza, só no pagar), Histórico,
 *   Data Vencimento, Valor Original, Saldo, IND.
 * No fim vêm uma linha "Total" e uma linha "Filtros aplicados: ..."; não são títulos.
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
import { serialParaIso, type Celula } from './xlsx';

export type LadoTitulo = 'pagar' | 'receber';

/** Como o título entra na projeção. */
export type SituacaoTitulo = 'confirmado' | 'provisao' | 'compensacao';

export interface NaturezaProtheus {
  /** Código da natureza financeira (ex.: "303002"); vazio se a natureza não tiver código. */
  codigo: string;
  /** Texto completo como veio da planilha (ex.: "303002 - DESPESA - COMBUSTIVEIS"). */
  descricao: string;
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
export function interpretarExportacao(linhas: Celula[][]): ExportacaoProtheus {
  const cabecalho = (linhas[0] ?? []).map((c) => chave(String(c ?? '')));
  const col = (...nomes: string[]): number => cabecalho.findIndex((c) => nomes.includes(c));

  const iParticipante = cabecalho.findIndex((c) => c.startsWith('codlojanome'));
  const nomeParticipante = iParticipante >= 0 ? cabecalho[iParticipante]! : '';
  const lado: LadoTitulo | null = nomeParticipante.includes('fornecedor')
    ? 'pagar'
    : nomeParticipante.includes('cliente')
      ? 'receber'
      : null;

  const indices = {
    filial: col('filial'),
    titulo: col('titulo'),
    parcela: col('parcela'),
    tipo: col('tipo'),
    natureza: col('original', 'natureza'),
    historico: col('historico'),
    vencimento: col('datavencimento', 'vencimento', 'vencto', 'vencreal'),
    valorOriginal: col('valororiginal'),
    saldo: col('saldo'),
  };
  const faltando = [
    indices.filial < 0 && 'Filial',
    indices.titulo < 0 && 'Título',
    indices.vencimento < 0 && 'Data Vencimento',
    indices.saldo < 0 && 'Saldo',
    lado === null && 'Cod/Loja/NomeFornecedor ou Cod/Loja/NomeCliente',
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
      avisos.push(`Linha ${i + 1}: ignorada (filial, vencimento ou saldo ilegível).`);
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
      participante: texto(iParticipante),
      natureza: naturezaTexto
        ? { codigo: /^\s*(\d+)\s*-/.exec(naturezaTexto)?.[1] ?? '', descricao: naturezaTexto }
        : null,
      historico: texto(indices.historico),
      vencimento,
      valorOriginal: lerValor(l[indices.valorOriginal] ?? null) ?? saldo,
      saldo,
      linha: i + 1,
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
