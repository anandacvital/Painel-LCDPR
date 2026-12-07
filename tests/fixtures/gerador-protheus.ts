/**
 * Gera exportações SINTÉTICAS de contas a pagar e a receber "no formato do Protheus" (.xlsx).
 *
 * Reproduz SÓ a estrutura das colunas da exportação real (nomes de coluna, filial "0701 - Nome",
 * tipo PR para provisão, linha "Total" e "Filtros aplicados" no fim, tags com prefixo "x:").
 * Filiais, nomes, naturezas, valores e datas são INVENTADOS a partir de uma semente fixa.
 * Nunca use este gerador com dados reais.
 */

/** Gerador pseudoaleatório com semente (mesma semente = mesmo arquivo, para os testes). */
function sorteador(semente: number): () => number {
  let s = semente >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Valor = string | number | null;

/** Filiais fictícias: prefixos 07, 15, 16 e 17 = produtores; 03 = empresa (deve ser ignorada). */
export const FILIAIS_EXEMPLO = [
  '0701 - FAZENDA EXEMPLO ALFA',
  '0702 - FAZENDA EXEMPLO BETA',
  '1501 - SITIO EXEMPLO GAMA',
  '1601 - FAZENDA EXEMPLO DELTA',
  '1602 - FAZENDA EXEMPLO EPSILON',
  '1701 - FAZENDA EXEMPLO ZETA',
  '0301 - EMPRESA EXEMPLO LTDA',
];

const NATUREZAS_DESPESA = [
  '910001 - DESPESA - COMBUSTIVEIS',
  '910002 - DESPESA - PECAS PARA MANUTENCAO',
  '910003 - DESPESA - FERTILIZANTES E CORRETIVOS',
  '910004 - DESPESA - DEFENSIVOS AGRICOLAS',
  '910005 - DESPESA - SERVICOS DE TERCEIROS PF',
  '910006 - DESPESA - ARRENDAMENTO DE TERRAS',
  '920001 - DESPESA - EMPRESTIMOS E FINANCIAMENTOS',
  '930001 - INVESTIMENTO - MAQUINAS E IMPLEMENTOS',
  'APLICACAO - NATUREZA APLICACOES',
];

/** Uma linha de título no formato da exportação. */
interface LinhaTitulo {
  filial: string;
  titulo: string;
  parcela: string;
  tipo: string;
  participante: string;
  natureza: string;
  historico: string;
  vencimento: string; // AAAA-MM-DD
  valor: number; // reais com 2 casas
  saldo: number;
}

function serialExcel(iso: string): number {
  const [a, m, d] = iso.split('-').map(Number) as [number, number, number];
  return Math.round((Date.UTC(a, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

function dataAleatoria(sortear: () => number, inicio: string, dias: number): string {
  const base = Date.parse(`${inicio}T00:00:00Z`);
  return new Date(base + Math.floor(sortear() * dias) * 86_400_000).toISOString().slice(0, 10);
}

/** Títulos sintéticos (a pagar ou a receber), com provisões, adiantamento e vencidos. */
export function gerarTitulos(lado: 'pagar' | 'receber', semente: number): LinhaTitulo[] {
  const sortear = sorteador(semente);
  const escolher = <T,>(lista: readonly T[]): T => lista[Math.floor(sortear() * lista.length)]!;
  const linhas: LinhaTitulo[] = [];
  const quantidade = lado === 'pagar' ? 90 : 50;
  for (let i = 0; i < quantidade; i++) {
    const filial = escolher(FILIAIS_EXEMPLO);
    const provisao = sortear() < 0.15;
    // A receber: ~25% vencidos em 2026 (títulos em atraso); o resto de dez/2026 a dez/2027.
    const vencido = lado === 'receber' && sortear() < 0.25;
    const vencimento = vencido ? dataAleatoria(sortear, '2026-08-01', 120) : dataAleatoria(sortear, '2026-12-01', 395);
    const valor = Math.round((500 + sortear() * (lado === 'pagar' ? 40_000 : 120_000)) * 100) / 100;
    // Poucos títulos com baixa parcial: saldo menor que o valor original.
    const saldo = sortear() < 0.05 ? Math.round(valor * 50) / 100 : valor;
    linhas.push({
      filial,
      titulo: String(100000000 + Math.floor(sortear() * 899999999)),
      parcela: sortear() < 0.4 ? String(1 + Math.floor(sortear() * 6)).padStart(3, '0') : '',
      tipo: provisao ? 'PR' : escolher(['NF', 'NF', 'NF', 'BOL', 'FTF']),
      participante: `${String(1000 + i).padStart(6, '0')} - 01 - ${lado === 'pagar' ? 'FORNECEDOR' : 'CLIENTE'} FICTICIO ${i + 1}`,
      natureza: lado === 'pagar' ? escolher(NATUREZAS_DESPESA) : '',
      historico: provisao ? 'PREVISAO EXEMPLO' : sortear() < 0.5 ? '' : 'HISTORICO EXEMPLO',
      vencimento,
      valor,
      saldo,
    });
  }
  if (lado === 'receber') {
    // Um recebimento de arrendamento: deve gerar o aviso de receita não rural.
    linhas.push({
      filial: '0702 - FAZENDA EXEMPLO BETA',
      titulo: '000000002',
      parcela: '',
      tipo: 'NF',
      participante: '008888 - 01 - CLIENTE FICTICIO ARRENDATARIO',
      natureza: '',
      historico: 'ARRENDAMENTO DE PASTO EXEMPLO',
      vencimento: '2026-12-20',
      valor: 5000,
      saldo: 5000,
    });
  }
  if (lado === 'pagar') {
    // Um adiantamento a fornecedor (PA): não é pagamento futuro, deve ficar fora da projeção.
    linhas.push({
      filial: '0701 - FAZENDA EXEMPLO ALFA',
      titulo: '000000001',
      parcela: '',
      tipo: 'PA',
      participante: '009999 - 01 - FORNECEDOR FICTICIO ADIANTAMENTO',
      natureza: '910003 - DESPESA - FERTILIZANTES E CORRETIVOS',
      historico: 'ADIANTAMENTO EXEMPLO',
      vencimento: '2026-12-15',
      valor: 10000,
      saldo: 10000,
    });
  }
  return linhas;
}

/**
 * Formato da planilha: "bi" = exportação do BI (aba "Export", coluna Cod/Loja/Nome, natureza com
 * descrição, linhas Total e Filtros); "protheus" = "Listagem do Browse" feita direto no Protheus
 * (título na 1ª linha, cliente/fornecedor, loja e nome separados, Vencto Real, natureza só com o
 * CÓDIGO nos dois lados, sem Total).
 */
export type FormatoExportacao = 'bi' | 'protheus';

/** Natureza sintética do contas a receber no formato "protheus" (o BI não traz natureza no receber). */
function naturezaReceber(t: LinhaTitulo, i: number): string {
  if (/ARRENDAMENTO/.test(t.historico)) return '810002';
  return i % 10 === 3 ? '820001' : '810001';
}

/** Monta a planilha .xlsx (bytes) no mesmo formato da exportação. */
export function montarXlsx(lado: 'pagar' | 'receber', titulos: LinhaTitulo[], comprimir?: (d: Uint8Array) => Uint8Array, formato: FormatoExportacao = 'bi'): Uint8Array {
  if (formato === 'protheus') return montarXlsxProtheus(lado, titulos, comprimir);
  const cabecalho =
    lado === 'pagar'
      ? ['Filial', 'Título', 'Parcela', 'Tipo', 'Cod/Loja/NomeFornecedor', 'Original', 'Histórico', 'Data Vencimento', 'Valor Original', 'Saldo', 'IND']
      : ['Filial', 'Título', 'Parcela', 'Tipo', 'Cod/Loja/NomeCliente', 'Histórico', 'Data Vencimento', 'Valor Original', 'Saldo', 'IND'];
  const linhas: { valores: Valor[]; data?: number }[] = [{ valores: cabecalho }];
  titulos.forEach((t, i) => {
    const valores: Valor[] = [t.filial, t.titulo, t.parcela, t.tipo, t.participante];
    if (lado === 'pagar') valores.push(t.natureza);
    valores.push(t.historico, serialExcel(t.vencimento), t.valor, t.saldo, String(100000 + i));
    linhas.push({ valores, data: lado === 'pagar' ? 7 : 6 });
  });
  const somar = (k: 'valor' | 'saldo'): number => Math.round(titulos.reduce((s, t) => s + t[k] * 100, 0)) / 100;
  const total: Valor[] = Array(cabecalho.length).fill(null);
  total[0] = 'Total';
  total[cabecalho.length - 3] = somar('valor');
  total[cabecalho.length - 2] = somar('saldo');
  linhas.push({ valores: total }, { valores: [] }, {
    valores: ['Filtros aplicados:\nData é igual a ou está depois de 01/01/2026 e está antes de 01/01/2028\nSALDO maior que 0'],
  });

  return planilhaXlsx(linhas, 'Export', comprimir);
}

function montarXlsxProtheus(lado: 'pagar' | 'receber', titulos: LinhaTitulo[], comprimir?: (d: Uint8Array) => Uint8Array): Uint8Array {
  const quem = lado === 'pagar' ? ['Fornecedor', 'Loja', 'Nome Fornece'] : ['Cliente', 'Loja', 'Nome Cliente'];
  const cabecalho = ['Filial', 'Prefixo', 'No. Titulo', 'Parcela', 'Tipo', ...quem, 'DT Emissao', 'Vencimento', 'Vencto Real', 'Vlr.Titulo', 'Saldo', 'Natureza', 'Historico'];
  const linhas: { valores: Valor[]; data?: number[] }[] = [
    { valores: [lado === 'pagar' ? 'Contas a Pagar' : 'Contas a Receber'] },
    { valores: cabecalho },
  ];
  titulos.forEach((t, i) => {
    const [cod = '', loja = '', ...nome] = t.participante.split(' - ');
    // Vencto Real = data em que o banco paga/recebe: às vezes 2 dias depois do vencimento.
    const real = i % 7 === 0 ? new Date(Date.parse(`${t.vencimento}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10) : t.vencimento;
    const natureza = lado === 'pagar' ? (/^(\d+)/.exec(t.natureza)?.[1] ?? t.natureza.split(' ')[0] ?? '') : naturezaReceber(t, i);
    linhas.push({
      valores: [t.filial.replace(' - ', '-'), 'EX', t.titulo, t.parcela, t.tipo, cod, loja, nome.join(' - '), serialExcel('2026-01-02'), serialExcel(t.vencimento), serialExcel(real), t.valor, t.saldo, natureza, t.historico],
      data: [8, 9, 10],
    });
  });
  return planilhaXlsx(linhas, 'Listagem do Browse', comprimir);
}

/**
 * Cadastro de naturezas SINTÉTICO no formato da "Listagem do Browse" do Protheus: linhas do
 * relatório (Dt.Ref, Hora), cabeçalho Codigo/Descricao repetido a cada "página", grupos sintéticos.
 */
export function montarCadastroNaturezas(comprimir?: (d: Uint8Array) => Uint8Array): Uint8Array {
  const cab = ['Codigo', 'Descricao', 'Calcula IRRF', 'Tipo Naturez', 'Uso Natureza', 'Gera LCDPR ?'];
  const n = (codigo: string, descricao: string, sintetica: boolean, uso: string, lcdpr: string): Valor[] =>
    [codigo, descricao, 'Nao', sintetica ? 'Sintetico' : 'Analitico', uso, lcdpr];
  const linhas: { valores: Valor[] }[] = [
    { valores: ['Dt.Ref: 01/12/2026'] }, { valores: [] }, { valores: ['Hora: 08:00:00'] }, { valores: [] },
    { valores: cab },
    { valores: n('8', 'RECEITAS', true, 'Livre', '') },
    { valores: n('81', 'RECEITAS OPERACIONAIS', true, 'Contas a receber', '') },
    { valores: n('810001', 'RECEITA - VENDA DE GRAOS', false, 'Contas a receber', 'Sim') },
    { valores: n('810002', 'RECEITA - ARRENDAMENTO DE PASTOS', false, 'Contas a receber', 'Sim') },
    { valores: n('82', 'RECEITAS DE EMPRESTIMOS E APLICACOES', true, 'Livre', '') },
    { valores: n('820001', 'RECEITA - EMPRESTIMOS', false, 'Contas a receber', 'Não') },
    { valores: n('9', 'DESPESAS', true, 'Contas a pagar', '') },
    { valores: n('91', 'DESPESAS OPERACIONAIS', true, 'Contas a pagar', '') },
    { valores: n('910001', 'DESPESA - COMBUSTIVEIS', false, 'Contas a pagar', 'Sim') },
    { valores: n('910002', 'DESPESA - PECAS PARA MANUTENCAO', false, 'Contas a pagar', 'Sim') },
    { valores: n('910003', 'DESPESA - FERTILIZANTES E CORRETIVOS', false, 'Contas a pagar', 'Sim') },
    { valores: [] },
    { valores: ['Dt.Ref: 01/12/2026'] },
    { valores: cab }, // cabeçalho repetido da "página 2"
    { valores: n('910004', 'DESPESA - DEFENSIVOS AGRICOLAS', false, 'Contas a pagar', 'Sim') },
    { valores: n('910005', 'DESPESA - SERVICOS DE TERCEIROS PF', false, 'Contas a pagar', 'Sim') },
    { valores: n('910006', 'DESPESA - ARRENDAMENTO DE TERRAS', false, 'Contas a pagar', 'Sim') },
    { valores: n('92', 'EMPRESTIMOS E FINANCIAMENTOS', true, 'Contas a pagar', '') },
    { valores: n('920001', 'DESPESA - EMPRESTIMOS E FINANCIAMENTOS', false, 'Contas a pagar', '') },
    { valores: n('93', 'INVESTIMENTOS', true, 'Livre', '') },
    { valores: n('930001', 'INVESTIMENTO - MAQUINAS E IMPLEMENTOS', false, 'Contas a pagar', 'Sim') },
    { valores: n('930002', 'AQUISICAO - IMOVEIS RURAIS VTN', false, 'Contas a pagar', 'Não') },
    { valores: n('94', 'DESPESAS DOS SOCIOS (COMPARTILHADO)', true, 'Livre', '') },
    { valores: n('940001', 'DESPESA - FAZENDA SEDE EXEMPLO', false, 'Livre', 'Sim') },
    { valores: n('APLICACAO', 'NATUREZA APLICACOES', false, 'Livre', 'Sim') },
  ];
  return planilhaXlsx(linhas, '01-0101 - Listagem do Browse', comprimir);
}

/** Planilha .xlsx de uma aba (células de texto em linha, números e datas com estilo dd/mm/aaaa). */
function planilhaXlsx(linhas: { valores: Valor[]; data?: number | number[] }[], nomeAba: string, comprimir?: (d: Uint8Array) => Uint8Array): Uint8Array {
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const celula = (v: Valor, data: boolean): string => {
    if (v === null || v === '') return '<x:c />';
    if (typeof v === 'number') return `<x:c${data ? ' s="1"' : ''}><x:v>${v}</x:v></x:c>`;
    return `<x:c t="inlineStr"><x:is><x:t>${esc(v)}</x:t></x:is></x:c>`;
  };
  const ehData = (l: { data?: number | number[] }, i: number): boolean => (Array.isArray(l.data) ? l.data.includes(i) : i === l.data);
  const corpo = linhas
    .map((l) => `<x:row>${l.valores.map((v, i) => celula(v, ehData(l, i))).join('')}</x:row>`)
    .join('');
  const ns = 'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const nsR = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const arquivos: [string, string][] = [
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml" /><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" /><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml" /><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" /><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml" /></Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="utf-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="/xl/workbook.xml" Id="R1" /></Relationships>',
    ],
    [
      'xl/workbook.xml',
      `<?xml version="1.0" encoding="utf-8"?><x:workbook ${ns}><x:sheets><x:sheet name="${esc(nomeAba)}" sheetId="1" r:id="Rexemplo1" ${nsR} /></x:sheets></x:workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      '<?xml version="1.0" encoding="utf-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet1.xml" Id="Rexemplo1" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="/xl/styles.xml" Id="Rexemplo2" /></Relationships>',
    ],
    [
      'xl/styles.xml',
      `<?xml version="1.0" encoding="utf-8"?><x:styleSheet ${ns}><x:numFmts count="1"><x:numFmt numFmtId="164" formatCode="dd/mm/yyyy" /></x:numFmts><x:fonts count="1"><x:font><x:sz val="11" /><x:name val="Calibri" /></x:font></x:fonts><x:fills count="1"><x:fill><x:patternFill patternType="none" /></x:fill></x:fills><x:borders count="1"><x:border><x:left /><x:right /><x:top /><x:bottom /><x:diagonal /></x:border></x:borders><x:cellXfs count="2"><x:xf numFmtId="0" fontId="0" fillId="0" borderId="0" /><x:xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1" /></x:cellXfs></x:styleSheet>`,
    ],
    ['xl/worksheets/sheet1.xml', `﻿<?xml version="1.0" encoding="utf-8"?><x:worksheet ${ns}><x:sheetData>${corpo}</x:sheetData></x:worksheet>`],
  ];
  return zipSemCompressao(arquivos.map(([nome, conteudo]) => [nome, new TextEncoder().encode(conteudo)]), comprimir);
}

/**
 * ZIP com os arquivos guardados sem compressão (método 0): simples e aceito pelo Excel.
 * Com `comprimir` (deflate puro), grava no método 8, como o Excel faz (usado nos testes).
 */
export function zipSemCompressao(arquivos: [string, Uint8Array][], comprimir?: (d: Uint8Array) => Uint8Array): Uint8Array {
  const partes: Uint8Array[] = [];
  const diretorio: Uint8Array[] = [];
  let posicao = 0;
  for (const [nome, original] of arquivos) {
    const nomeBytes = new TextEncoder().encode(nome);
    const crc = crc32(original);
    const dados = comprimir ? comprimir(original) : original;
    const metodo = comprimir ? 8 : 0;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // bit 11: nomes em UTF-8
    local.setUint16(8, metodo, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, dados.length, true);
    local.setUint32(22, original.length, true);
    local.setUint16(26, nomeBytes.length, true);
    partes.push(new Uint8Array(local.buffer), nomeBytes, dados);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(10, metodo, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, dados.length, true);
    central.setUint32(24, original.length, true);
    central.setUint16(28, nomeBytes.length, true);
    central.setUint32(42, posicao, true);
    diretorio.push(new Uint8Array(central.buffer), nomeBytes);
    posicao += 30 + nomeBytes.length + dados.length;
  }
  const tamanhoDiretorio = diretorio.reduce((s, p) => s + p.length, 0);
  const fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true);
  fim.setUint16(8, arquivos.length, true);
  fim.setUint16(10, arquivos.length, true);
  fim.setUint32(12, tamanhoDiretorio, true);
  fim.setUint32(16, posicao, true);
  const todas = [...partes, ...diretorio, new Uint8Array(fim.buffer)];
  const saida = new Uint8Array(todas.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of todas) {
    saida.set(p, o);
    o += p.length;
  }
  return saida;
}

function crc32(dados: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of dados) {
    crc ^= b;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
