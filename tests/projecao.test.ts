/**
 * Projeções (LCDPR + Protheus), com planilhas e LCDPR 100% fictícios:
 * - leitura do .xlsx (ZIP guardado e comprimido, tags com prefixo "x:", rodapé Total/Filtros);
 * - distribuição dos títulos por CPF (condomínio 50/50, filiais fora, empresas, PA, provisão);
 * - caixa mês a mês, IRPF projetado e conferência de possíveis baixas.
 */
import { sugerirNatureza } from '../src/domain/deparaNaturezas';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { analisarBytes } from '../src/parser/analisar';
import { formatarReais } from '../src/domain/dinheiro';
import { totalizar } from '../src/domain/agregacoes';
import {
  chaveTitulo,
  distribuirTitulos,
  mesclarConfigSalva,
  irpfProjetado,
  novaConfigProjecao,
  possiveisBaixas,
  projetarCaixa,
  sugerirVinculos,
  type ConfigProjecao,
} from '../src/domain/projecao';
import { interpretarExportacao, lerData, lerValor, type TituloProtheus } from '../src/protheus/titulos';
import { lerPrimeiraAba, serialParaIso } from '../src/protheus/xlsx';
import { gerarTitulos, montarXlsx } from './fixtures/gerador-protheus';
import { csvParcelas } from '../src/ui/projecoes/modulo';

const fixture = (nome: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${nome}`, import.meta.url)));
const lerExportacao = async (bytes: Uint8Array) => interpretarExportacao(await lerPrimeiraAba(bytes));
const lcdpr = (nome: string) => analisarBytes(fixture(nome), nome).arquivo;

const CPF_A = '11053427786';
const CPF_B = '22222222222';

function titulo(p: Partial<TituloProtheus>): TituloProtheus {
  return {
    lado: 'pagar', filial: '0702', nomeFilial: 'FAZENDA X', prefixo: '07', titulo: '1', parcela: '', tipo: 'NF',
    situacao: 'confirmado', participante: 'FORNECEDOR', natureza: { codigo: '910001', descricao: '910001 - DESPESA - COMBUSTIVEIS' },
    historico: '', vencimento: '2026-12-15', valorOriginal: 100_00, saldo: 100_00, linha: 2, ...p,
    ...(p.filial && !p.prefixo ? { prefixo: p.filial.slice(0, 2) } : {}),
  };
}

const config = (extra: Partial<ConfigProjecao> = {}): ConfigProjecao => ({
  ...novaConfigProjecao(),
  vinculos: { '07': [{ cpf: CPF_A, percentual: 10000 }], '16': [{ cpf: CPF_A, percentual: 5000 }, { cpf: CPF_B, percentual: 5000 }] },
  ...extra,
});

describe('leitura da planilha do Protheus', () => {
  it('lê o contas a pagar de exemplo (formato da exportação real, sem compressão)', async () => {
    const e = await lerExportacao(fixture('exemplo-protheus-pagar.xlsx'));
    expect(e.lado).toBe('pagar');
    expect(e.titulos).toHaveLength(91);
    expect(e.avisos).toEqual([]); // a soma dos saldos bate com a linha "Total"
    expect(e.filtros).toContain('SALDO maior que 0');
    const pa = e.titulos.find((t) => t.tipo === 'PA')!;
    expect(pa.situacao).toBe('compensacao');
    expect(e.titulos.some((t) => t.situacao === 'provisao')).toBe(true);
    const t = e.titulos[0]!;
    expect(t.filial).toMatch(/^\d{4}$/);
    expect(t.prefixo).toBe(t.filial.slice(0, 2));
    expect(t.natureza?.codigo).toMatch(/^\d{6}$|^$/);
    expect(t.vencimento).toMatch(/^202[67]-\d{2}-\d{2}$/);
  });

  it('lê o contas a receber (sem natureza) e o ZIP comprimido como o Excel grava', async () => {
    const bytes = montarXlsx('receber', gerarTitulos('receber', 1617), (d) => new Uint8Array(deflateRawSync(d)));
    const comprimido = await lerExportacao(bytes);
    const guardado = await lerExportacao(fixture('exemplo-protheus-receber.xlsx'));
    expect(comprimido.lado).toBe('receber');
    expect(comprimido.titulos).toEqual(guardado.titulos);
    expect(comprimido.titulos.every((t) => t.natureza === null)).toBe(true);
  });

  it('recusa planilha que não é exportação do Protheus, dizendo a coluna que falta', () => {
    expect(() => interpretarExportacao([['Data', 'Valor']])).toThrow(/Filial/);
  });

  it('converte valores e datas', () => {
    expect(lerValor(1692.96)).toBe(169296);
    expect(lerValor(0.1 + 0.2)).toBe(30);
    expect(lerValor('1.692,96')).toBe(169296);
    expect(lerValor('')).toBeNull();
    expect(lerData(46374)).toBe('2026-12-18');
    expect(serialParaIso(46374)).toBe('2026-12-18');
    expect(lerData('05/01/2027')).toBe('2027-01-05');
    expect(lerData('2027-01-05')).toBe('2027-01-05');
  });
});

describe('distribuição dos títulos', () => {
  it('divide o condomínio 50/50 sem perder centavo e ignora empresas, filiais fora e adiantamentos', () => {
    const titulos = [
      titulo({ filial: '1602', saldo: 101 }), // condomínio: 0,51 + 0,50
      titulo({ filial: '0301', titulo: '2' }), // empresa
      titulo({ filial: '0701', titulo: '3' }), // fora do livro caixa
      titulo({ filial: '0702', titulo: '4', tipo: 'PA', situacao: 'compensacao' }),
    ];
    const d = distribuirTitulos(titulos, config(), '2026-12-07');
    const condominio = d.parcelas.filter((p) => p.titulo.filial === '1602');
    expect(condominio.map((p) => p.cpf)).toEqual([CPF_A, CPF_B]);
    expect(condominio.reduce((s, p) => s + p.valor, 0)).toBe(101);
    expect(d.semVinculo.map((s) => s.prefixo)).toEqual(['03']);
    expect(d.filiaisFora.map((f) => f.filial)).toEqual(['0701']);
    expect(d.compensacoes).toHaveLength(1);
    // A filial fora vira parcela marcada (só soma se a pessoa ligar a simulação).
    expect(d.parcelas.find((p) => p.titulo.filial === '0701')?.filialFora).toBe(true);
  });

  it('atrasado entra no primeiro mês da projeção; natureza de empréstimo fica fora do resultado', () => {
    const titulos = [
      titulo({ vencimento: '2026-08-10', lado: 'receber', natureza: null }),
      titulo({ titulo: '2', natureza: { codigo: '920001', descricao: '920001 - DESPESA - EMPRESTIMOS E FINANCIAMENTOS' } }),
      titulo({ titulo: '3', natureza: { codigo: '', descricao: 'APLICACAO - NATUREZA APLICACOES' } }),
    ];
    const d = distribuirTitulos(titulos, config(), '2026-12-07');
    expect(d.inicioProjecao).toBe('2026-12');
    const [rec, emp, apl] = d.parcelas;
    expect(rec).toMatchObject({ atrasado: true, mes: '2026-12', classe: 'receita', diasAtraso: 119 });
    expect(emp!.classe).toBe('fora-saida');
    expect(apl!.classe).toBe('fora-saida');
    expect(sugerirNatureza('pagar', { codigo: '303002', descricao: '303002 - DESPESA - COMBUSTIVEIS' }).classe).toBe('resultado');
    // A pessoa pode mudar a classificação.
    const d2 = distribuirTitulos(titulos, config({ naturezas: { 'pagar|920001': 'resultado' } }), '2026-12-07');
    expect(d2.parcelas[1]!.classe).toBe('despesa');
  });

  it('aponta recebimento de arrendamento e permite tirar o cliente da receita rural', () => {
    const t = titulo({ lado: 'receber', natureza: null, historico: 'ARRENDAMENTO DE PASTO', participante: 'CLIENTE A' });
    expect(distribuirTitulos([t], config(), '2026-12-01').parcelas[0]!.alertaReceita).toBe('RECEITA-ARRENDAMENTO');
    const fora = distribuirTitulos([t], config({ clientesFora: ['CLIENTE A'] }), '2026-12-01').parcelas[0]!;
    expect(fora.classe).toBe('fora-entrada');
  });

  it('sugere o vínculo pelo primeiro nome do produtor no nome da filial', () => {
    const s = sugerirVinculos([titulo({ filial: '0702', nomeFilial: 'FAZENDA PRODUTOR SANTA FE' })], [{ cpf: CPF_A, nome: 'PRODUTOR EXEMPLO FICTICIO' }, { cpf: CPF_B, nome: 'OUTRA PESSOA' }]);
    expect(s).toEqual({ '07': [{ cpf: CPF_A, percentual: 10000 }] });
  });
});

describe('caixa e IRPF projetados com o LCDPR de exemplo (prévia até outubro de 2026)', () => {
  const arquivos = ['exemplo-lcdpr-2024.txt', 'exemplo-lcdpr-2025.txt', 'exemplo-lcdpr-2026-previa-ate-outubro.txt'].map(lcdpr);
  const doAno = arquivos.filter((a) => a.anoBase === 2026);
  const titulos = [
    titulo({ lado: 'receber', natureza: null, vencimento: '2026-12-20', saldo: 500_000_00, valorOriginal: 500_000_00 }),
    titulo({ titulo: '2', linha: 3, vencimento: '2026-12-10', saldo: 120_000_00, valorOriginal: 120_000_00 }),
    titulo({ titulo: '3', linha: 4, vencimento: '2027-01-15', saldo: 80_000_00, valorOriginal: 80_000_00 }),
    titulo({ titulo: '4', linha: 5, vencimento: '2026-12-28', tipo: 'PR', situacao: 'provisao', saldo: 30_000_00 }),
  ];

  it('realizado até outubro, aviso de novembro sem dados e projeção a partir de dezembro', () => {
    const cfg = config();
    const d = distribuirTitulos(titulos, cfg, '2026-12-07');
    expect(d.inicioProjecao).toBe('2026-12');
    const c = projetarCaixa(doAno, d, cfg, 2026);
    expect(c.meses.map((m) => m.mes).at(-1)).toBe('2027-01');
    expect(c.meses.find((m) => m.mes === '2026-10')!.tipo).toBe('realizado');
    expect(c.meses.find((m) => m.mes === '2026-11')!.tipo).toBe('sem-dados');
    expect(c.avisos[0]).toMatch(/nov\/2026/);
    const dez = c.meses.find((m) => m.mes === '2026-12')!;
    expect(dez).toMatchObject({ receitas: 500_000_00, despesas: 120_000_00, provDespesas: 30_000_00 });
    // Caixa da atividade em outubro = saldo informado pelo LCDPR (começa em zero em janeiro).
    const out = c.meses.find((m) => m.mes === '2026-10')!;
    const ultimo = [...doAno[0]!.lancamentos].sort((a, b) => a.data.iso.localeCompare(b.data.iso) || a.linha - b.linha).at(-1)!;
    expect(out.saldoAtividade).toBe(ultimo.saldo);
    expect(dez.saldoAtividade).toBe(ultimo.saldo + 500_000_00 - 120_000_00);
    // Provisão ligada: soma ao caixa, continua visível na linha própria.
    const comProv = projetarCaixa(doAno, d, { ...cfg, incluirProvisoes: true }, 2026);
    expect(comProv.meses.find((m) => m.mes === '2026-12')!.saldoAtividade).toBe(dez.saldoAtividade - 30_000_00);
  });

  it('IRPF do ano = realizado do LCDPR + títulos até 31/12; janeiro aparece como despesa antecipável', () => {
    const cfg = config();
    const d = distribuirTitulos(titulos, cfg, '2026-12-07');
    const t = totalizar(doAno[0]!.lancamentos);
    const p = irpfProjetado(arquivos, d.parcelas, cfg, 2026, CPF_A, 'PRODUTOR', 0);
    expect(p.realizado).toEqual({ receitas: t.receitas, despesas: t.despesas });
    expect(p.previsto).toEqual({ receitas: 500_000_00, despesas: 120_000_00 });
    expect(p.provisoes.despesas).toBe(30_000_00);
    expect(p.entrada.receitaBruta).toBe(t.receitas + 500_000_00);
    expect(p.despesasProximoAno).toBe(80_000_00);
    expect(p.receitasDezembro).toBe(500_000_00);
    expect(p.realizadoAte).toBe('2026-10');
    const comProv = irpfProjetado(arquivos, d.parcelas, { ...cfg, incluirProvisoes: true }, 2026, CPF_A, 'PRODUTOR', 0);
    expect(comProv.entrada.despesas).toBe(p.entrada.despesas + 30_000_00);
  });

  it('mês em que o LCDPR termina e a exportação começa = misto (realizado + títulos), sem buraco', () => {
    const cfg = config();
    const d = distribuirTitulos(titulos, cfg, '2026-10-20');
    expect(d.inicioProjecao).toBe('2026-10');
    const c = projetarCaixa(doAno, d, cfg, 2026);
    const out = c.meses.find((m) => m.mes === '2026-10')!;
    expect(out.tipo).toBe('misto');
    const t = totalizar(doAno[0]!.lancamentos.filter((l) => l.data.iso.startsWith('2026-10')));
    expect(out.receitas).toBe(t.receitas);
    expect(c.meses.find((m) => m.mes === '2026-11')!.tipo).toBe('projetado');
    expect(c.avisos.join(' ')).not.toMatch(/sem dados/i);
  });

  it('antecipar despesa de janeiro para dezembro baixa o resultado do ano e não mexe nas receitas', () => {
    const cfg = config();
    const t3 = titulos[2]!;
    const base = distribuirTitulos(titulos, cfg, '2026-12-07');
    const ant = distribuirTitulos(titulos, cfg, '2026-12-07', { antecipar: new Set([chaveTitulo(t3)]), mesAntecipacao: '2026-12' });
    const p3 = ant.parcelas.find((p) => p.titulo === t3)!;
    expect(p3).toMatchObject({ mes: '2026-12', antecipado: true });
    const a = irpfProjetado(arquivos, base.parcelas, cfg, 2026, CPF_A, 'PRODUTOR', 0);
    const b = irpfProjetado(arquivos, ant.parcelas, cfg, 2026, CPF_A, 'PRODUTOR', 0);
    expect(b.entrada.despesas).toBe(a.entrada.despesas + 80_000_00);
    expect(b.entrada.receitaBruta).toBe(a.entrada.receitaBruta);
    expect(b.despesasProximoAno).toBe(0);
    // Receita marcada por engano não é antecipada (só despesa do contas a pagar).
    const rec = distribuirTitulos(titulos, cfg, '2026-12-07', { antecipar: new Set([chaveTitulo(titulos[0]!)]), mesAntecipacao: '2026-11' });
    expect(rec.parcelas.find((p) => p.titulo === titulos[0])!.antecipado).toBe(false);
  });

  it('título atrasado com lançamento de mesmo valor no LCDPR perto do vencimento = possível baixa pendente', () => {
    const l = doAno[0]!.lancamentos.find((x) => x.tipoLanc === '2' && x.saida > 0)!;
    const atrasado = titulo({ vencimento: l.data.iso, saldo: l.saida, valorOriginal: l.saida });
    const d = distribuirTitulos([atrasado], config(), '2026-12-07');
    const achados = possiveisBaixas(d.parcelas, new Map([[CPF_A, arquivos]]));
    expect(achados).toHaveLength(1);
    expect(achados[0]!.lancamento).toBe(l);
  });

  it('CSV com uma linha por parcela, sem fórmula e com separador ;', () => {
    const cfg = config();
    const d = distribuirTitulos(titulos, cfg, '2026-12-07');
    const csv = csvParcelas(d.parcelas, cfg, new Map([[CPF_A, 'PRODUTOR']]));
    const linhas = csv.replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(linhas).toHaveLength(d.parcelas.length + 1);
    expect(linhas[0]).toContain('Entra na soma');
    expect(linhas[1]!.split(';')[0]).toBe('PRODUTOR');
  });
});

describe('filiais fora do livro caixa', () => {
  it('0709 está no padrão e entra numa configuração salva antiga, sem voltar filial que a pessoa tirou', () => {
    expect(novaConfigProjecao().filiaisFora).toContain('0709');
    const antiga = { ...novaConfigProjecao(), filiaisFora: ['0701', '1601', '1701'] } as Partial<ConfigProjecao>;
    delete antiga.filiaisForaPadraoVistas;
    const m = mesclarConfigSalva(antiga);
    expect(m.filiaisFora).toEqual(['0701', '1601', '1701', '0709']);
    // Salva de novo e reabre: tirar a 0709 agora é respeitado.
    expect(mesclarConfigSalva({ ...m, filiaisFora: ['0701'] }).filiaisFora).toEqual(['0701']);
    const d = distribuirTitulos([titulo({ filial: '0709' })], config(), '2026-12-07');
    expect(d.parcelas.every((p) => p.filialFora)).toBe(true);
  });
});

describe('relatório de planejamento do IRPF das Projeções', () => {
  it('traz resumo, memória com parcela a deduzir, cenários e o anexo dos títulos selecionados', async () => {
    const { htmlPlanejamentoProjecao, htmlSelecionados } = await import('../src/report/planejamentoProjecao');
    const arquivos = ['exemplo-lcdpr-2025.txt', 'exemplo-lcdpr-2026-previa-ate-outubro.txt'].map(lcdpr);
    const cfg = config();
    const jan = titulo({ titulo: '77', linha: 9, vencimento: '2027-01-20', saldo: 40_000_00, valorOriginal: 40_000_00, participante: 'FORNECEDOR TESTE' });
    const titulos = [jan, titulo({ titulo: '78', linha: 10, vencimento: '2026-12-20', saldo: 10_000_00, valorOriginal: 10_000_00 })];
    const base = distribuirTitulos(titulos, cfg, '2026-12-07');
    const sel = distribuirTitulos(titulos, cfg, '2026-12-07', { antecipar: new Set([chaveTitulo(jan)]), mesAntecipacao: '2026-12' });
    const irpf = (d: typeof base) => [irpfProjetado(arquivos, d.parcelas, cfg, 2026, CPF_A, 'PRODUTOR TESTE', 0)];
    const dados = {
      rotuloProdutor: 'PRODUTOR TESTE', ano: 2026, hoje: '2026-12-07', premissas: ['premissa'],
      base: irpf(base), comSelecionados: irpf(sel), potencialJanFev: irpf(sel),
      selecionados: sel.parcelas.filter((p) => p.antecipado), candidatos: [],
      atrasadoReceber: 0, atrasadoPagar: 0, possiveisBaixas: 0, receitasSuspeitas: 0,
      nomes: new Map([[CPF_A, 'PRODUTOR TESTE']]),
    };
    const html = htmlPlanejamentoProjecao(dados);
    expect(html).toContain('Plano de ação até 31/12/2026');
    expect(html).toContain('Parcela a deduzir');
    expect(html).toContain('Alíquota da tabela');
    expect(html).toContain('Anexo: títulos selecionados para antecipar');
    expect(html).toContain('FORNECEDOR TESTE');
    expect(html).toContain('20/01/2027');
    expect(html).toContain('Total antecipado (1)');
    expect(html).not.toContain('CTN, art. 116'); // cuidados desligados por padrão
    const { definirCuidados } = await import('../src/report/impressao');
    definirCuidados(true);
    try {
      expect(htmlPlanejamentoProjecao(dados)).toContain('CTN, art. 116');
    } finally {
      definirCuidados(false);
    }
    const so = htmlSelecionados({ ...dados, selecionados: [] });
    expect(so).toContain('Nenhum título marcado');
  });
});

describe('quadro resultado real x 20% lado a lado', () => {
  it('mostra base e imposto dos dois cenários de cada produtor, com total e destaque do menor', async () => {
    const { quadroRealX20 } = await import('../src/report/realX20');
    const { calcularIrpf } = await import('../src/domain/irpf');
    const a = calcularIrpf({ receitaBruta: 1_000_000_00, despesas: 900_000_00, ano: 2026 });
    const b = calcularIrpf({ receitaBruta: 1_000_000_00, despesas: 100_000_00, ano: 2026 });
    const html = quadroRealX20([{ nome: 'A', irpf: a }, { nome: 'B', irpf: b }]);
    expect(html).toContain('Resultado real (art. 4º)');
    expect(html).toContain('20% da receita bruta (art. 5º)');
    expect(html).toContain(formatarReais(a.real.impostoEstimado).replace('R$ ', ''));
    expect(html).toContain(formatarReais(b.presumido.impostoEstimado).replace('R$ ', ''));
    expect(html.match(/rel-melhor/g)).toHaveLength(2);
    expect(html).toContain('Total geral (imposto de cada CPF calculado separadamente, art. 13)');
  });
});
