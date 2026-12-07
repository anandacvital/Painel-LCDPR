/**
 * Exportação feita DIRETO no Protheus ("Listagem do Browse", fase 21) + cadastro de naturezas
 * e de-para sugerido. Tudo com planilhas 100% fictícias (tests/fixtures/gerador-protheus.ts).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { sugerirNatureza } from '../src/domain/deparaNaturezas';
import { distribuirTitulos, mesclarConfigSalva, novaConfigProjecao, type ConfigProjecao } from '../src/domain/projecao';
import { ehCadastroNaturezas, gruposDaNatureza, interpretarCadastroNaturezas } from '../src/protheus/naturezas';
import { aplicarCadastro, codigoNatureza, interpretarExportacao } from '../src/protheus/titulos';
import { lerPrimeiraAba } from '../src/protheus/xlsx';
import { gerarTitulos, montarCadastroNaturezas, montarXlsx } from './fixtures/gerador-protheus';

const fixture = (nome: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${nome}`, import.meta.url)));
const comprimir = (d: Uint8Array) => new Uint8Array(deflateRawSync(d));
const CPF = '11053427786';
const config = (extra: Partial<ConfigProjecao> = {}): ConfigProjecao => ({
  ...novaConfigProjecao(),
  vinculos: { '07': [{ cpf: CPF, percentual: 10000 }], '16': [{ cpf: CPF, percentual: 10000 }], '17': [{ cpf: CPF, percentual: 10000 }] },
  filiaisFora: [],
  ...extra,
});

describe('exportação direta do Protheus ("Listagem do Browse")', () => {
  it('lê o contas a pagar: cabeçalho na 2ª linha, participante em 3 colunas, Vencto Real e natureza só com código', async () => {
    const bi = interpretarExportacao(await lerPrimeiraAba(fixture('exemplo-protheus-pagar.xlsx')));
    const direto = interpretarExportacao(await lerPrimeiraAba(fixture('exemplo-protheus-direto-pagar.xlsx')));
    expect(direto.lado).toBe('pagar');
    expect(direto.titulos).toHaveLength(bi.titulos.length);
    expect(direto.avisos).toEqual([]);
    const t = direto.titulos[0]!;
    expect(t.linha).toBe(3); // linha da planilha: título na 1, cabeçalho na 2
    expect(t.filial).toBe(bi.titulos[0]!.filial);
    expect(t.nomeFilial).toBe(bi.titulos[0]!.nomeFilial);
    expect(t.participante.split('/')).toHaveLength(3);
    expect(t.natureza?.codigo).toBe(bi.titulos[0]!.natureza?.codigo);
    // Vencto Real tem preferência: no título 0 (i % 7 === 0) ele é 2 dias depois do vencimento.
    expect(Date.parse(t.vencimento) - Date.parse(bi.titulos[0]!.vencimento)).toBe(2 * 86_400_000);
    expect(direto.titulos.find((x) => x.tipo === 'PA')!.situacao).toBe('compensacao');
    expect(direto.titulos.reduce((s, x) => s + x.saldo, 0)).toBe(bi.titulos.reduce((s, x) => s + x.saldo, 0));
  });

  it('lê o contas a receber com natureza (o BI não trazia)', async () => {
    const bytes = montarXlsx('receber', gerarTitulos('receber', 1617), comprimir, 'protheus');
    const e = interpretarExportacao(await lerPrimeiraAba(bytes));
    expect(e.lado).toBe('receber');
    expect(e.titulos.every((t) => t.natureza?.codigo)).toBe(true);
    expect(e.titulos.find((t) => /ARRENDAMENTO/.test(t.historico))!.natureza!.codigo).toBe('810002');
  });

  it('código da natureza: número do começo, ou a célula inteira quando é só um código', () => {
    expect(codigoNatureza('303002 - DESPESA - COMBUSTIVEIS')).toBe('303002');
    expect(codigoNatureza('602007')).toBe('602007');
    expect(codigoNatureza('APLICACAO')).toBe('APLICACAO');
    expect(codigoNatureza('APLICACAO - NATUREZA APLICACOES')).toBe('');
  });
});

describe('cadastro de naturezas', () => {
  it('reconhece o cadastro, pula cabeçalhos repetidos e monta a árvore', async () => {
    const linhas = await lerPrimeiraAba(montarCadastroNaturezas(comprimir));
    expect(ehCadastroNaturezas(linhas)).toBe(true);
    const c = interpretarCadastroNaturezas(linhas);
    expect(c.itens['Codigo']).toBeUndefined();
    expect(c.itens['910004']).toMatchObject({ descricao: 'DESPESA - DEFENSIVOS AGRICOLAS', sintetica: false, geraLcdpr: true });
    expect(c.itens['92']!.sintetica).toBe(true);
    expect(c.itens['920001']!.geraLcdpr).toBeNull();
    expect(c.itens['APLICACAO']!.descricao).toBe('NATUREZA APLICACOES');
    expect(gruposDaNatureza('940001', c).map((g) => g.codigo)).toEqual(['9', '94']);
    // A planilha de títulos não é confundida com cadastro.
    expect(ehCadastroNaturezas(await lerPrimeiraAba(fixture('exemplo-protheus-direto-pagar.xlsx')))).toBe(false);
  });

  it('completa a natureza dos títulos com descrição, grupos e "Gera LCDPR ?"', async () => {
    const c = interpretarCadastroNaturezas(await lerPrimeiraAba(montarCadastroNaturezas()));
    const e = interpretarExportacao(await lerPrimeiraAba(fixture('exemplo-protheus-direto-pagar.xlsx')));
    const completos = aplicarCadastro(e.titulos, c);
    const emp = completos.find((t) => t.natureza?.codigo === '920001')!;
    expect(emp.natureza).toMatchObject({ descricao: '920001 - DESPESA - EMPRESTIMOS E FINANCIAMENTOS', grupos: 'DESPESAS › EMPRESTIMOS E FINANCIAMENTOS', geraLcdpr: null });
    // Aplicar duas vezes dá o mesmo resultado (o cadastro pode chegar antes ou depois).
    expect(aplicarCadastro(completos, c)).toEqual(completos);
    expect(aplicarCadastro(e.titulos, null)).toEqual(e.titulos);
  });
});

describe('de-para sugerido das naturezas', () => {
  const n = (descricao: string, grupos = '') => ({ codigo: '1', descricao, grupos });
  it.each([
    ['pagar', 'DESPESA - COMBUSTIVEIS', 'resultado', false],
    ['pagar', 'DESPESA - JUROS DE EMPRESTIMOS', 'resultado', false],
    ['pagar', 'DESPESA - EMPRESTIMOS E FINANCIAMENTOS', 'fora', false],
    ['pagar', 'AQUISICAO - IMOVEIS RURAIS VTN', 'fora', false],
    ['pagar', 'DESPESA - RETIRADA FULANO (PARTICULAR)', 'fora', false],
    ['pagar', 'DESPESA - ADIANTAMENTO PARA COMPRAS (PA)', 'fora', false],
    ['pagar', 'DESPESA - CONSORCIOS', 'fora', true],
    ['pagar', 'AQUISICAO - AERONAVES', 'fora', true],
    ['pagar', 'REPASSE A TERCEIROS REF. ARRENDAMENTO DE CANA', 'fora', true],
    ['pagar', 'DESPESA - CONSTRUCAO DE BARRACAO', 'fora', true],
    ['pagar', 'CUSTO - COMPRAS DE MERCADORIAS REVENDA', 'resultado', true],
    ['pagar', 'DESPESA - ARRENDAMENTO DE SOJA', 'resultado', false],
    ['receber', 'RECEITA - VENDA DE SOJA', 'resultado', false],
    ['receber', 'RECEITA - ARRENDAMENTO DE PASTOS', 'fora', true],
    ['receber', 'RECEITA - VENDA DE IMOVEL RURAL (VTN)', 'fora', false],
    ['receber', 'RECEITA - VENDA IMOBILIZADO', 'resultado', true],
    ['receber', 'RECEITA - APLICACOES FINANCEIRAS', 'fora', false],
    ['receber', 'RECEITA - REEMBOLSOS DIVERSOS', 'fora', true],
  ] as const)('%s · %s → %s (duvidosa: %s)', (lado, descricao, classe, duvidosa) => {
    expect(sugerirNatureza(lado, n(descricao))).toMatchObject({ classe, duvidosa });
  });

  it('usa o grupo quando a descrição não diz nada (ex.: despesa dentro de "DESPESAS DOS SOCIOS")', () => {
    expect(sugerirNatureza('pagar', n('DESPESA - FAZENDA SEDE', 'DESPESAS › DESPESAS DOS SOCIOS (COMPARTILHADO)'))).toMatchObject({ classe: 'fora', duvidosa: true });
    expect(sugerirNatureza('pagar', n('DESPESA - FAZENDA SEDE', 'DESPESAS › DESPESAS AGRICULTURA')).classe).toBe('resultado');
  });

  it('sem cadastro (só o código) sugere resultado e pede o cadastro', () => {
    const s = sugerirNatureza('pagar', { codigo: '602007', descricao: '602007' });
    expect(s.classe).toBe('resultado');
    expect(s.motivo).toMatch(/cadastro de naturezas/);
  });

  it('natureza do receber "fora" tira o título da receita; a escolha da pessoa vence', async () => {
    const c = interpretarCadastroNaturezas(await lerPrimeiraAba(montarCadastroNaturezas()));
    const e = interpretarExportacao(await lerPrimeiraAba(montarXlsx('receber', gerarTitulos('receber', 1617), undefined, 'protheus')));
    const titulos = aplicarCadastro(e.titulos, c).filter((t) => t.situacao !== 'compensacao');
    const arr = titulos.find((t) => t.natureza?.codigo === '810002')!;
    const emp = titulos.find((t) => t.natureza?.codigo === '820001' && ['07', '16', '17'].includes(t.prefixo))!;
    const d = distribuirTitulos([arr, emp], config(), '2026-12-01');
    expect(d.parcelas.map((p) => p.classe)).toEqual(['fora-entrada', 'fora-entrada']);
    const d2 = distribuirTitulos([arr], config({ naturezas: { 'receber|810002': 'resultado' } }), '2026-12-01');
    expect(d2.parcelas[0]!.classe).toBe('receita');
  });
});

describe('configuração salva antes da fase 21', () => {
  it('passa a escolha antiga (texto da natureza, "despesa") para a chave nova (lado|código, "resultado")', () => {
    const cfg = mesclarConfigSalva({ naturezas: { '920001 - DESPESA - EMPRESTIMOS E FINANCIAMENTOS': 'despesa', 'APLICACAO - NATUREZA APLICACOES': 'fora' } as never });
    expect(cfg.naturezas).toEqual({ 'pagar|920001': 'resultado', 'pagar|APLICACAO - NATUREZA APLICACOES': 'fora' });
    expect(mesclarConfigSalva({ naturezas: { 'receber|810002': 'resultado' } }).naturezas).toEqual({ 'receber|810002': 'resultado' });
  });
});
