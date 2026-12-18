/**
 * Ajustes do Livro Caixa após análise (pedido da Ananda, 18/12/2026), com LCDPR 100% fictícios:
 * - efeito somado por CPF e ano, sem deixar receita ou despesa negativa;
 * - Planejamento IRPF: a base do imposto muda, o caixa e o realizado do arquivo não;
 * - ajuste de ano anterior entra no prejuízo encadeado;
 * - Projeções: o IRPF projetado (LCDPR + Protheus) usa os mesmos ajustes;
 * - relatórios mostram a tabela dos ajustes (com o motivo escapado).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { analisarBytes } from '../src/parser/analisar';
import { totalizar } from '../src/domain/agregacoes';
import { ajusteValido, aplicarAjustes, efeitoAjustes, type AjusteLivroCaixa } from '../src/domain/ajustesCaixa';
import { planejarProdutor } from '../src/domain/planejamento';
import { irpfProjetado, novaConfigProjecao } from '../src/domain/projecao';
import { montarVisao } from '../src/ui/painel/contexto';
import { htmlPlanejamento } from '../src/report/planejamento';
import { tabelaAjustesRelatorio } from '../src/report/ajustesCaixa';

const ler = (arquivo: string) => analisarBytes(readFileSync(new URL(`./fixtures/${arquivo}`, import.meta.url)), arquivo);
const p2 = ['exemplo-condomino-lcdpr-2024.txt', 'exemplo-condomino-lcdpr-2025.txt'].map(ler);
const p1 = ['exemplo-lcdpr-2024.txt', 'exemplo-lcdpr-2025.txt', 'exemplo-lcdpr-2026-previa-ate-outubro.txt'].map(ler);
const R = (reais: number) => Math.round(reais * 100);
const cpfDe = (lista: typeof p1) => lista[0]!.arquivo.abertura!.cpf;

const ajuste = (a: Partial<AjusteLivroCaixa>): AjusteLivroCaixa => ({
  id: Math.random().toString(36),
  cpf: '00000000000',
  ano: 2025,
  tipo: 'receita',
  sentido: 'diminuir',
  valor: R(1000),
  motivo: 'teste',
  ...a,
});

describe('efeito dos ajustes', () => {
  it('soma por CPF e ano, com sinal pelo sentido', () => {
    const lista = [
      ajuste({ tipo: 'receita', sentido: 'diminuir', valor: R(300) }),
      ajuste({ tipo: 'receita', sentido: 'aumentar', valor: R(100) }),
      ajuste({ tipo: 'despesa', sentido: 'aumentar', valor: R(50) }),
      ajuste({ ano: 2024, valor: R(999) }),
      ajuste({ cpf: '11111111111', valor: R(999) }),
    ];
    const ef = efeitoAjustes(lista, '00000000000', 2025);
    expect(ef.lista).toHaveLength(3);
    expect(ef.receitas).toBe(R(-200));
    expect(ef.despesas).toBe(R(50));
  });

  it('não deixa receita ou despesa negativa e avisa', () => {
    expect(aplicarAjustes({ receitaBruta: R(100), despesas: R(10) }, { receitas: R(-150), despesas: 0 })).toEqual({ receitaBruta: 0, despesas: R(10), limitado: true });
    expect(aplicarAjustes({ receitaBruta: R(100), despesas: R(10) }, { receitas: R(5), despesas: R(-5) }).limitado).toBe(false);
  });

  it('descarta ajuste inválido lido do navegador', () => {
    expect(ajusteValido(ajuste({}))).toBe(true);
    expect(ajusteValido({ ...ajuste({}), valor: -5 })).toBe(false);
    expect(ajusteValido({ ...ajuste({}), tipo: 'outro' })).toBe(false);
    expect(ajusteValido(null)).toBe(false);
  });
});

describe('Planejamento IRPF com ajustes', () => {
  const arquivos = p1.map((r) => r.arquivo);
  const cpf = cpfDe(p1);

  it('muda a base do imposto, mas não o realizado do arquivo nem o caixa', () => {
    const sem = planejarProdutor(arquivos, 2025)!;
    const com = planejarProdutor(arquivos, 2025, {
      ajustes: [
        ajuste({ cpf, tipo: 'receita', sentido: 'diminuir', valor: R(20_000), motivo: 'Arrendamento' }),
        ajuste({ cpf, tipo: 'despesa', sentido: 'aumentar', valor: R(5_000), motivo: 'Despesa não lançada' }),
      ],
    })!;
    expect(com.realizado).toEqual(sem.realizado);
    expect(com.caixaFimAno).toEqual(sem.caixaFimAno);
    expect(com.ajustes.antes).toEqual({ receitaBruta: sem.entrada.receitaBruta, despesas: sem.entrada.despesas });
    expect(com.entrada.receitaBruta).toBe(sem.entrada.receitaBruta - R(20_000));
    expect(com.entrada.despesas).toBe(sem.entrada.despesas + R(5_000));
    expect(com.irpf.resultado).toBe(sem.irpf.resultado - R(25_000));
    // O simulador parte da base ajustada.
    expect(com.simulacao.antes.receitaBruta).toBe(com.entrada.receitaBruta);
  });

  it('ajuste de outro CPF ou outro ano não mexe no ano planejado', () => {
    const sem = planejarProdutor(arquivos, 2025)!;
    const com = planejarProdutor(arquivos, 2025, { ajustes: [ajuste({ cpf: 'outro' }), ajuste({ cpf, ano: 2026 })] })!;
    expect(com.entrada).toEqual(sem.entrada);
    expect(com.ajustes.lista).toHaveLength(0);
  });

  it('na prévia com projeção, o ajuste soma ao ano projetado', () => {
    const sem = planejarProdutor(arquivos, 2026)!;
    expect(sem.usaProjecao).toBe(true);
    const com = planejarProdutor(arquivos, 2026, { ajustes: [ajuste({ cpf, ano: 2026, tipo: 'despesa', sentido: 'diminuir', valor: R(1_000) })] })!;
    expect(com.entrada.despesas).toBe(sem.entrada.despesas - R(1_000));
    expect(com.caixaFimAno).toEqual(sem.caixaFimAno);
  });

  it('ajuste de ano anterior entra no prejuízo encadeado (condômino com prejuízo em 2024)', () => {
    const arq2 = p2.map((r) => r.arquivo);
    const cpf2 = cpfDe(p2);
    const sem = planejarProdutor(arq2, 2025)!;
    const prej2024 = -totalizar(arq2[0]!.lancamentos).resultado;
    expect(sem.prejuizo.saldoNoInicio).toBe(prej2024);
    // Despesa pessoal de R$ 1.000 tirada de 2024: o prejuízo diminui R$ 1.000.
    const com = planejarProdutor(arq2, 2025, { ajustes: [ajuste({ cpf: cpf2, ano: 2024, tipo: 'despesa', sentido: 'diminuir', valor: R(1_000) })] })!;
    expect(com.prejuizo.saldoNoInicio).toBe(prej2024 - R(1_000));
    expect(com.entrada.receitaBruta).toBe(sem.entrada.receitaBruta);
  });

  it('o relatório mostra os ajustes e escapa o motivo', () => {
    const analises = [...p1];
    const v = montarVisao(analises, 'todos', 2025, 'somar')!;
    const plano = planejarProdutor(arquivos, 2025, { ajustes: [ajuste({ cpf, motivo: '<b>Arrendamento</b>', valor: R(20_000) })] })!;
    const html = htmlPlanejamento(v, [plano], { cpfSimulacao: '', anteciparDespesas: 0, postergarReceitas: 0, usarProjecao: true });
    expect(html).toContain('Ajustes do Livro Caixa após análise');
    expect(html).toContain('Receita bruta ajustada');
    expect(html).toContain('&lt;b&gt;Arrendamento&lt;/b&gt;');
    expect(html).not.toContain('<b>Arrendamento</b>');
    // Sem ajuste, nada muda no relatório.
    const limpo = htmlPlanejamento(v, [planejarProdutor(arquivos, 2025)!], { cpfSimulacao: '', anteciparDespesas: 0, postergarReceitas: 0, usarProjecao: true });
    expect(limpo).not.toContain('Ajustes do Livro Caixa');
    expect(tabelaAjustesRelatorio([])).toBe('');
  });
});

describe('Projeções com ajustes', () => {
  it('o IRPF projetado soma os ajustes ao realizado + previsto', () => {
    const arquivos = p1.map((r) => r.arquivo);
    const cpf = cpfDe(p1);
    const cfg = novaConfigProjecao();
    const sem = irpfProjetado(arquivos, [], cfg, 2026, cpf, 'PRODUTOR', 0);
    const com = irpfProjetado(arquivos, [], cfg, 2026, cpf, 'PRODUTOR', 0, [ajuste({ cpf, ano: 2026, tipo: 'receita', sentido: 'aumentar', valor: R(7_000) })]);
    expect(com.realizado).toEqual(sem.realizado);
    expect(com.entrada.receitaBruta).toBe(sem.entrada.receitaBruta + R(7_000));
    expect(com.ajustes.receitas).toBe(R(7_000));
  });
});
