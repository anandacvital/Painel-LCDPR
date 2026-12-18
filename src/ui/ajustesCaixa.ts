/**
 * TELA DOS AJUSTES DO LIVRO CAIXA APÓS ANÁLISE (pedido da Ananda, 18/12/2026).
 *
 * Um só bloco, usado em dois lugares com a MESMA lista de ajustes:
 * - aba Planejamento IRPF do Painel (simulador, real x 20%, prejuízo);
 * - módulo Projeções (IRPF projetado com o Protheus).
 * Assim, o ajuste digitado num lugar já vale no outro, como o prejuízo inicial.
 *
 * O cálculo fica em domain/ajustesCaixa.ts. Aqui só se desenha o formulário, a lista e o
 * resumo "Livro Caixa → ajustes → base ajustada" por produtor, e se ligam os botões.
 * Tudo que a pessoa digita (motivo) passa por esc() antes de ir para a tela.
 */
import { MOTIVOS_SUGERIDOS, novoIdAjuste, valorComSinal, type AjusteLivroCaixa, type SentidoAjuste, type TipoAjuste } from '../domain/ajustesCaixa';
import { formatarReais, lerReais, reaisParaCampo, type Centavos } from '../domain/dinheiro';
import { esc } from './html';
import { iconeAlerta } from './icones';

/** Onde a lista vive (EstadoPlano do Painel) e como avisar que mudou (gravar com "Manter"). */
export interface EstadoAjustesCaixa {
  ajustesCaixa: AjusteLivroCaixa[];
  aoMudarAjustesCaixa?: (lista: AjusteLivroCaixa[]) => void;
  /** true quando os ajustes estão sendo guardados no navegador. */
  cenariosGuardados?: () => boolean;
}

/** Resumo de um produtor: base do Livro Caixa antes e depois dos ajustes. */
export interface ResumoAjusteProdutor {
  cpf: string;
  nome: string;
  antes: { receitaBruta: Centavos; despesas: Centavos };
  depois: { receitaBruta: Centavos; despesas: Centavos };
  limitado: boolean;
}

const ROTULO_TIPO: Record<TipoAjuste, string> = { receita: 'Receita', despesa: 'Despesa' };
const ROTULO_SENTIDO: Record<SentidoAjuste, string> = { aumentar: 'Aumentar', diminuir: 'Diminuir' };

/**
 * @param produtores produtores (CPF) que podem receber ajuste neste ano
 * @param ano ano-calendário mostrado
 * @param rotuloBase "Livro Caixa" no Painel; "LCDPR + Protheus" nas Projeções
 */
export function blocoAjustesCaixa(
  e: EstadoAjustesCaixa,
  produtores: readonly { cpf: string; nome: string }[],
  ano: number,
  resumos: readonly ResumoAjusteProdutor[],
  rotuloBase = 'Livro Caixa',
): string {
  if (!produtores.length) return '';
  const cpfs = new Set(produtores.map((p) => p.cpf));
  const nomeDe = new Map(produtores.map((p) => [p.cpf, p.nome]));
  const lista = e.ajustesCaixa.filter((a) => a.ano === ano && cpfs.has(a.cpf));
  const outrosAnos = e.ajustesCaixa.filter((a) => a.ano !== ano && cpfs.has(a.cpf)).length;
  const guardados = e.cenariosGuardados?.() ?? false;
  const comAjuste = resumos.filter((r) => lista.some((a) => a.cpf === r.cpf));
  // Cor pelo efeito no RESULTADO (verde aumenta, vermelho diminui): despesa a mais fica vermelha.
  const efeito = (a: AjusteLivroCaixa): string => {
    const v = valorComSinal(a);
    const noResultado = a.tipo === 'receita' ? v : -v;
    return `<span class="${noResultado > 0 ? 'agro' : 'negativo'}">${v > 0 ? '+' : ''}${formatarReais(v)}</span>`;
  };

  return `
    <details class="card ajustes-caixa" data-bloco-ajustes ${lista.length ? 'open' : ''}>
      <summary><h3>Ajustes do Livro Caixa após análise</h3> <span class="ajuda">${lista.length ? `${lista.length} ajuste(s) em ${ano} considerados no IRPF` : 'nenhum ajuste: clique para incluir'}</span></summary>
      <p class="ajuda">Valores a aumentar ou diminuir na receita ou na despesa depois da análise detalhada do Livro Caixa (por exemplo: arrendamento lançado como receita rural, despesa paga e não lançada, despesa pessoal). Os ajustes entram no IRPF estimado do Planejamento e das Projeções, mas NÃO mudam o arquivo, os relatórios do Livro Caixa nem a ficha da DIRPF. Se o ajuste for definitivo, corrija o LCDPR antes de transmitir.</p>
      <div class="filtros ajustes-form">
        ${produtores.length > 1
          ? `<label>Produtor<select data-aj-novo="cpf">${produtores.map((p) => `<option value="${esc(p.cpf)}">${esc(p.nome)}</option>`).join('')}</select></label>`
          : `<input type="hidden" data-aj-novo="cpf" value="${esc(produtores[0]!.cpf)}" />`}
        <label>Na<select data-aj-novo="tipo"><option value="receita">Receita</option><option value="despesa">Despesa</option></select></label>
        <label>Ajuste<select data-aj-novo="sentido"><option value="diminuir">Diminuir</option><option value="aumentar">Aumentar</option></select></label>
        <label class="campo-valor">Valor (R$)<input type="text" inputmode="decimal" data-aj-novo="valor" placeholder="0,00" /></label>
        <label class="campo-texto ajustes-motivo">Motivo<input type="text" data-aj-novo="motivo" maxlength="120" list="motivos-ajuste" placeholder="o que a análise encontrou" /></label>
        <datalist id="motivos-ajuste">${MOTIVOS_SUGERIDOS.map((m) => `<option value="${esc(m.texto)}"></option>`).join('')}</datalist>
        <button type="button" class="botao" data-aj-incluir>Incluir ajuste</button>
      </div>
      ${lista.length ? `
      <div class="tabela-rolagem">
        <table class="tabela tabela-compacta tabela-ajustes">
          <thead><tr>${produtores.length > 1 ? '<th>Produtor</th>' : ''}<th>Na</th><th>Ajuste</th><th class="num">Valor (R$)</th><th>Motivo</th><th class="num">Efeito</th><th></th></tr></thead>
          <tbody>${lista.map((a) => `
            <tr>
              ${produtores.length > 1 ? `<td>${esc(nomeDe.get(a.cpf) ?? a.cpf)}</td>` : ''}
              <td>${ROTULO_TIPO[a.tipo]}</td>
              <td>${ROTULO_SENTIDO[a.sentido]}</td>
              <td class="num"><input type="text" inputmode="decimal" class="campo-tabela" data-aj-valor="${esc(a.id)}" value="${esc(reaisParaCampo(a.valor))}" aria-label="Valor do ajuste" /></td>
              <td><input type="text" class="campo-tabela" data-aj-motivo="${esc(a.id)}" value="${esc(a.motivo)}" maxlength="120" aria-label="Motivo do ajuste" /></td>
              <td class="num">${efeito(a)}</td>
              <td><button type="button" class="botao-link perigo" data-aj-apagar="${esc(a.id)}">apagar</button></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>` : ''}
      ${comAjuste.length ? `
      <div class="tabela-rolagem">
        <table class="tabela tabela-compacta tabela-ajustes-resumo">
          <thead><tr><th>Produtor</th><th class="num">Receita (${esc(rotuloBase)})</th><th class="num">Receita ajustada</th><th class="num">Despesa (${esc(rotuloBase)})</th><th class="num">Despesa ajustada</th><th class="num">Resultado ajustado</th></tr></thead>
          <tbody>${comAjuste.map((r) => `
            <tr><td>${esc(r.nome)}</td>
              <td class="num">${formatarReais(r.antes.receitaBruta)}</td><td class="num agro">${formatarReais(r.depois.receitaBruta)}</td>
              <td class="num">${formatarReais(r.antes.despesas)}</td><td class="num negativo">${formatarReais(r.depois.despesas)}</td>
              <td class="num"><strong>${formatarReais(r.depois.receitaBruta - r.depois.despesas)}</strong></td></tr>`).join('')}
          </tbody>
        </table>
      </div>` : ''}
      ${resumos.some((r) => r.limitado) ? `<p class="plano-alerta">${iconeAlerta}Algum ajuste diminui mais do que a receita ou a despesa do ano: o valor foi zerado. Confira o que foi digitado.</p>` : ''}
      ${outrosAnos ? `<p class="ajuda" data-sem-recolher>Há ${outrosAnos} ajuste(s) de outros anos destes produtores (aparecem ao escolher o ano; os de anos anteriores entram no prejuízo encadeado).</p>` : ''}
      <p class="ajuda" data-sem-recolher>${guardados ? 'Os ajustes ficam guardados só neste navegador.' : 'Os ajustes ficam só nesta página. Para guardá-los neste navegador, marque "Manter as análises neste computador" no topo.'}</p>
    </details>`;
}

/** Liga o formulário e a lista. `redesenhar` refaz a tela com os números novos. */
export function ligarAjustesCaixa(raiz: HTMLElement, e: EstadoAjustesCaixa, ano: number, redesenhar: () => void): void {
  const bloco = raiz.querySelector<HTMLElement>('[data-bloco-ajustes]');
  if (!bloco) return;
  const campo = <T extends HTMLElement>(nome: string): T => bloco.querySelector<T>(`[data-aj-novo="${nome}"]`)!;
  const avisar = (): void => e.aoMudarAjustesCaixa?.(e.ajustesCaixa);
  const lerValor = (input: HTMLInputElement): Centavos | null => {
    const c = lerReais(input.value);
    const ok = c !== null && c > 0;
    input.setCustomValidity(ok ? '' : 'Digite um valor maior que zero, no formato 50.000,00');
    if (!ok) input.reportValidity();
    return ok ? c : null;
  };
  /** Depois de redesenhar, o bloco continua aberto e visível (a pessoa estava nele). */
  const redesenharAqui = (): void => {
    redesenhar();
    const novo = raiz.querySelector<HTMLDetailsElement>('[data-bloco-ajustes]');
    if (novo) novo.open = true;
  };

  // Motivo sugerido já escolhe "Na" e "Ajuste" (a pessoa pode trocar depois).
  campo<HTMLInputElement>('motivo').addEventListener('change', (ev) => {
    const m = MOTIVOS_SUGERIDOS.find((x) => x.texto === (ev.target as HTMLInputElement).value);
    if (!m) return;
    campo<HTMLSelectElement>('tipo').value = m.tipo;
    campo<HTMLSelectElement>('sentido').value = m.sentido;
  });

  bloco.querySelector<HTMLButtonElement>('[data-aj-incluir]')!.addEventListener('click', () => {
    const valor = lerValor(campo<HTMLInputElement>('valor'));
    if (valor === null) return;
    e.ajustesCaixa.push({
      id: novoIdAjuste(),
      cpf: campo<HTMLInputElement | HTMLSelectElement>('cpf').value,
      ano,
      tipo: campo<HTMLSelectElement>('tipo').value as TipoAjuste,
      sentido: campo<HTMLSelectElement>('sentido').value as SentidoAjuste,
      valor,
      motivo: campo<HTMLInputElement>('motivo').value.trim() || 'Ajuste sem descrição',
    });
    avisar();
    redesenharAqui();
  });

  bloco.querySelectorAll<HTMLInputElement>('[data-aj-valor]').forEach((i) => {
    i.addEventListener('change', () => {
      const a = e.ajustesCaixa.find((x) => x.id === i.dataset.ajValor);
      const valor = lerValor(i);
      if (!a || valor === null) return;
      a.valor = valor;
      avisar();
      redesenharAqui();
    });
  });
  bloco.querySelectorAll<HTMLInputElement>('[data-aj-motivo]').forEach((i) => {
    i.addEventListener('change', () => {
      const a = e.ajustesCaixa.find((x) => x.id === i.dataset.ajMotivo);
      if (!a) return;
      a.motivo = i.value.trim() || 'Ajuste sem descrição';
      avisar();
      redesenharAqui();
    });
  });
  bloco.querySelectorAll<HTMLButtonElement>('[data-aj-apagar]').forEach((b) => {
    b.addEventListener('click', () => {
      e.ajustesCaixa = e.ajustesCaixa.filter((x) => x.id !== b.dataset.ajApagar);
      avisar();
      redesenharAqui();
    });
  });
}
