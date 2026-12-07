/** Memória de cálculo do IRPF: deixa a parcela a deduzir explícita. */
import { describe, expect, it } from 'vitest';
import { impostoProgressivo, memoriaImposto, textoMemoriaImposto } from '../src/domain/irpf';

describe('memória de cálculo do imposto (parcela a deduzir visível)', () => {
  it('base × 27,5% − parcela a deduzir da tabela anual de 2026 = imposto', () => {
    const m = memoriaImposto(670_888_213, 2026);
    expect(m.aliquota).toBe(0.275);
    expect(m.bruto).toBe(184_494_259);
    expect(m.deduzir).toBe(1_090_466);
    expect(m.imposto).toBe(m.bruto - m.deduzir);
    expect(m.imposto).toBe(impostoProgressivo(670_888_213, 2026));
    expect(textoMemoriaImposto(m)).toMatch(/× 27,5% = R\$\s1\.844\.942,59 − parcela a deduzir R\$\s10\.904,66 = R\$\s1\.834\.037,93/);
  });
  it('mostra a redução da Lei 15.270/2025 quando ela existe e a faixa isenta', () => {
    const m = memoriaImposto(6_000_000, 2026);
    expect(m.reducao).toBeGreaterThan(0);
    expect(textoMemoriaImposto(m)).toMatch(/Lei nº 15\.270\/2025/);
    expect(textoMemoriaImposto(memoriaImposto(2_000_000, 2026))).toMatch(/isenta/);
  });
});
