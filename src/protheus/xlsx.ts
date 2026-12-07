/**
 * Lê a PRIMEIRA aba de uma planilha .xlsx e devolve as linhas como listas de valores.
 *
 * Por quê sem biblioteca: ver `zip.ts`. E por quê sem `DOMParser`: a leitura roda no
 * Web Worker (fora da tela), onde o navegador não oferece o leitor de XML. Como a planilha
 * exportada pelo Protheus usa só células simples (texto, número e data), um leitor
 * enxuto por expressões regulares é suficiente e fácil de testar.
 *
 * Datas: no .xlsx a data é um NÚMERO (dias desde 30/12/1899) com um "formato de data".
 * Aqui devolvemos o número cru; quem sabe qual coluna é data converte com `serialParaIso`.
 */
import { lerZip } from './zip';

/** Valor de uma célula: texto, número ou vazio. */
export type Celula = string | number | null;

/** Lê o .xlsx e devolve as linhas da primeira aba (cada linha é uma lista de células). */
export async function lerPrimeiraAba(bytes: Uint8Array): Promise<Celula[][]> {
  const arquivos = await lerZip(bytes);
  const texto = (nome: string): string | null => {
    const conteudo = arquivos.get(nome);
    if (!conteudo) return null;
    // Alguns geradores (como o do Protheus) prefixam as tags com o "apelido" do padrão:
    // <x:row>, <x:c>. Tiramos o prefixo para ler tudo do mesmo jeito.
    return new TextDecoder('utf-8').decode(conteudo).replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, '<$1');
  };

  const compartilhados = lerTextosCompartilhados(texto('xl/sharedStrings.xml') ?? '');
  const caminho = caminhoPrimeiraAba(texto('xl/workbook.xml'), texto('xl/_rels/workbook.xml.rels'));
  const aba = texto(caminho) ?? texto('xl/worksheets/sheet1.xml');
  if (aba === null) throw new Error('A planilha não tem nenhuma aba com dados.');
  return lerLinhas(aba, compartilhados);
}

/**
 * Textos repetidos ficam numa tabela única (sharedStrings) e as células guardam só o
 * número da posição. Um texto pode vir partido em trechos com formatação (<r><t>..</t></r>).
 */
function lerTextosCompartilhados(xml: string): string[] {
  const textos: string[] = [];
  for (const si of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) textos.push(juntarTrechos(si[1] ?? ''));
  return textos;
}

function juntarTrechos(xml: string): string {
  let resultado = '';
  // Ignora o "texto fonético" (<rPh>), que o Excel usa em japonês e não faz parte do valor.
  const semFonetico = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  for (const t of semFonetico.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)) resultado += decodificarXml(t[1] ?? '');
  return resultado;
}

/** Descobre o arquivo da primeira aba pela "relação" do workbook (nem sempre é sheet1.xml). */
function caminhoPrimeiraAba(workbook: string | null, relacoes: string | null): string {
  const padrao = 'xl/worksheets/sheet1.xml';
  if (!workbook || !relacoes) return padrao;
  const idRel = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(workbook)?.[1];
  if (!idRel) return padrao;
  for (const rel of relacoes.matchAll(/<Relationship\b[^>]*>/g)) {
    const tag = rel[0];
    if (atributo(tag, 'Id') !== idRel) continue;
    const alvo = atributo(tag, 'Target') ?? '';
    // O alvo pode ser relativo à pasta xl/ ("worksheets/sheet1.xml") ou absoluto ("/xl/...").
    return alvo.startsWith('/') ? alvo.slice(1) : `xl/${alvo}`;
  }
  return padrao;
}

function lerLinhas(xml: string, compartilhados: string[]): Celula[][] {
  const linhas: Celula[][] = [];
  for (const linha of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    // O número da linha (r="5") preserva linhas vazias no meio, como no Excel.
    const numero = Number(atributo(`<row ${linha[1] ?? ''}>`, 'r') ?? linhas.length + 1);
    while (linhas.length < numero - 1) linhas.push([]);
    const celulas: Celula[] = [];
    for (const c of (linha[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const abertura = `<c ${c[1] ?? ''}>`;
      const ref = atributo(abertura, 'r');
      const coluna = ref ? indiceColuna(ref) : celulas.length;
      while (celulas.length < coluna) celulas.push(null);
      celulas[coluna] = valorCelula(atributo(abertura, 't'), c[2] ?? '', compartilhados);
    }
    linhas.push(celulas);
  }
  return linhas;
}

function valorCelula(tipo: string | null, conteudo: string, compartilhados: string[]): Celula {
  if (tipo === 'inlineStr') return juntarTrechos(conteudo);
  const v = /<v>([\s\S]*?)<\/v>/.exec(conteudo)?.[1];
  if (v === undefined) return null;
  if (tipo === 's') return compartilhados[Number(v)] ?? null;
  if (tipo === 'str' || tipo === 'e') return decodificarXml(v);
  if (tipo === 'b') return v === '1' ? 'VERDADEIRO' : 'FALSO';
  const n = Number(v);
  return Number.isFinite(n) ? n : decodificarXml(v);
}

/** "AB12" → 27 (coluna A = 0). */
function indiceColuna(ref: string): number {
  const letras = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const l of letras) n = n * 26 + (l.charCodeAt(0) - 64);
  return n - 1;
}

/** Expressões já montadas por nome de atributo: criar uma RegExp por célula deixava a leitura lenta. */
const REGEX_ATRIBUTO = new Map<string, RegExp>();

function atributo(tag: string, nome: string): string | null {
  let re = REGEX_ATRIBUTO.get(nome);
  if (!re) REGEX_ATRIBUTO.set(nome, (re = new RegExp(`\\s${nome}="([^"]*)"`)));
  const m = re.exec(tag);
  return m ? decodificarXml(m[1] ?? '') : null;
}

function decodificarXml(s: string): string {
  if (!s.includes('&')) return s; // caso comum: nada a decodificar
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Número de série do Excel → data "AAAA-MM-DD".
 * O Excel conta dias desde 30/12/1899 (herança de um erro antigo do Lotus com 1900 bissexto);
 * usar essa base dá a data certa para qualquer dia depois de 01/03/1900.
 */
export function serialParaIso(serial: number): string {
  const ms = Math.round(serial) * 86_400_000 + Date.UTC(1899, 11, 30);
  return new Date(ms).toISOString().slice(0, 10);
}
