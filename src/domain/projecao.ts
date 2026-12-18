/**
 * PROJEÇÃO DE CAIXA E DE IRPF: LCDPR (realizado) + títulos em aberto do Protheus (previsto).
 *
 * Ideia: o LCDPR mostra o que JÁ foi pago e recebido; a exportação do Protheus (saldo > 0)
 * mostra o que AINDA vai ser pago e recebido. Juntando os dois, sem contagem dupla, temos o
 * caixa mês a mês e uma estimativa do IRPF rural do ano antes de 31/12.
 *
 * Regras (todas configuráveis na tela e guardadas só no navegador):
 * 1. FILIAL → PRODUTOR: o título vem por filial ("0701"), sem CPF. Os dois primeiros dígitos
 *    (prefixo) dizem de qual produtor é; um prefixo pode ser de vários CPFs (condomínio), com
 *    o percentual de cada um. Filiais da lista "fora do livro caixa" (padrão 0701, 1501, 1601, 1701,
 *    informado pela Ananda) ficam num bloco à parte e só somam se a pessoa ligar a simulação.
 * 2. CONDOMÍNIO: cada condômino escritura e tributa só a sua parte (Lei nº 8.023/1990, art. 13;
 *    Perguntas e Respostas do LCDPR, perguntas 47 e 52): o título é dividido pelo percentual.
 * 3. NATUREZA: "resultado" (receita/despesa rural) ou "fora do resultado" (só caixa), com sugestão
 *    do painel (domain/deparaNaturezas.ts) que a pessoa confirma. Empréstimos, financiamentos e
 *    aplicações ficam FORA. A exportação do BI não traz natureza no contas a receber: aí todo
 *    recebimento é receita rural, salvo cliente marcado como fora; o histórico é conferido pelo
 *    aviso de receita não rural do Validador (arrendamento, venda de terra, imobilizado).
 * 4. SITUAÇÃO: provisões (tipo PR) ficam numa linha separada e só entram se a pessoa ligar;
 *    adiantamentos e créditos (PA, RA, NCC, NDF) nunca entram (dinheiro já movimentado).
 * 5. ATRASADOS: título vencido e ainda em aberto entra no mês de início da projeção (o caixa
 *    não volta no tempo), com chave para tirar.
 * 6. Regime de caixa (Lei nº 8.023/1990, art. 4º): o título conta no ano em que for pago ou
 *    recebido, por isso usamos o VENCIMENTO como data provável do pagamento.
 */
import { valorDespesa, valorReceita } from './agregacoes';
import type { Centavos } from './dinheiro';
import { aplicarAjustes, efeitoAjustes, type AjusteLivroCaixa, type EfeitoAjustes } from './ajustesCaixa';
import { calcularIrpf, pontoEquilibrio, tabelaDoAno, type EntradaIrpf, type ResultadoIrpf } from './irpf';
import { chaveMes, mesesEntre } from './periodo';
import { planejarProdutor } from './planejamento';
import type { ArquivoLcdpr, Lancamento } from '../parser/modelo';
import { receitaNaoRural } from '../parser/validacoes';
import { codigoNatureza, type LadoTitulo, type NaturezaProtheus, type TituloProtheus } from '../protheus/titulos';
import { chaveNatureza, sugerirNatureza, type ClasseNatureza } from './deparaNaturezas';

// ---------------------------------------------------------------------------
// Configuração
// ---------------------------------------------------------------------------

export type { ClasseNatureza } from './deparaNaturezas';

export interface Participacao {
  cpf: string;
  /** Percentual em centésimos (10000 = 100,00%), como no LCDPR. */
  percentual: number;
}

export interface ConfigProjecao {
  /** Prefixo da filial ("07") → produtores e percentuais. Prefixo sem vínculo = ignorado (empresa). */
  vinculos: Record<string, Participacao[]>;
  /** Filiais (4 dígitos) que NÃO entram no livro caixa, mesmo com o prefixo vinculado. */
  filiaisFora: string[];
  /**
   * Classificação da natureza escolhida pela pessoa: chave = lado + código ("pagar|602007"),
   * valor = "resultado" (receita/despesa rural) ou "fora" (só caixa). Sem escolha, vale a sugestão.
   */
  naturezas: Record<string, ClasseNatureza>;
  /** Clientes (texto "Cod/Loja/Nome") cujos recebimentos NÃO são receita rural. */
  clientesFora: string[];
  incluirProvisoes: boolean;
  incluirAtrasados: boolean;
  /** Simular também as filiais fora do livro caixa (desligado por padrão). */
  incluirFiliaisFora: boolean;
  /**
   * Filiais-padrão que esta configuração já conhece. Serve para, quando a lista padrão ganha
   * uma filial nova, acrescentá-la a uma configuração salva sem desfazer o que a pessoa tirou.
   */
  filiaisForaPadraoVistas?: string[];
}

/** Filiais que a Ananda informou que não entram no livro caixa (07/12/2026; 0709 acrescentada no mesmo dia). */
export const FILIAIS_FORA_PADRAO: readonly string[] = ['0701', '0709', '1501', '1601', '1701'];

/** Lista padrão da primeira versão (antes de existir `filiaisForaPadraoVistas`). */
const FILIAIS_FORA_PADRAO_V1: readonly string[] = ['0701', '1501', '1601', '1701'];

/**
 * Configuração salva neste computador + padrões atuais. Campos novos ganham o valor padrão e
 * filiais-padrão novas entram em `filiaisFora`; uma filial que a pessoa tirou de propósito não volta.
 */
export function mesclarConfigSalva(salva: Partial<ConfigProjecao>): ConfigProjecao {
  const cfg: ConfigProjecao = { ...novaConfigProjecao(), ...salva };
  cfg.naturezas = migrarNaturezas((salva.naturezas ?? {}) as Record<string, string>);
  const vistas = salva.filiaisForaPadraoVistas ?? (salva.filiaisFora ? FILIAIS_FORA_PADRAO_V1 : FILIAIS_FORA_PADRAO);
  const novas = FILIAIS_FORA_PADRAO.filter((f) => !vistas.includes(f) && !cfg.filiaisFora.includes(f));
  cfg.filiaisFora = [...cfg.filiaisFora, ...novas];
  cfg.filiaisForaPadraoVistas = [...FILIAIS_FORA_PADRAO];
  return cfg;
}

export function novaConfigProjecao(): ConfigProjecao {
  return {
    vinculos: {},
    filiaisFora: [...FILIAIS_FORA_PADRAO],
    naturezas: {},
    clientesFora: [],
    incluirProvisoes: false,
    incluirAtrasados: true,
    incluirFiliaisFora: false,
    filiaisForaPadraoVistas: [...FILIAIS_FORA_PADRAO],
  };
}

function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
}

/** Chave da escolha da pessoa: o mesmo código pode ter sentido diferente no pagar e no receber. */
export const chaveEscolhaNatureza = (lado: LadoTitulo, n: NaturezaProtheus): string => `${lado}|${chaveNatureza(n)}`;

/** Classe da natureza: a escolha da pessoa, senão a sugestão do painel (ver deparaNaturezas.ts). */
export function classeNatureza(cfg: ConfigProjecao, lado: LadoTitulo, n: NaturezaProtheus | null): ClasseNatureza {
  return (n && cfg.naturezas[chaveEscolhaNatureza(lado, n)]) || sugerirNatureza(lado, n).classe;
}

/**
 * Configurações gravadas antes da fase 21 guardavam a escolha pelo TEXTO da natureza do contas a pagar
 * ("303002 - DESPESA - ...") com o valor "despesa". Passa para a chave nova ("pagar|303002") e "resultado".
 */
function migrarNaturezas(antigas: Record<string, string>): Record<string, ClasseNatureza> {
  const novas: Record<string, ClasseNatureza> = {};
  for (const [k, v] of Object.entries(antigas)) {
    const classe: ClasseNatureza = v === 'fora' ? 'fora' : 'resultado';
    if (/^(pagar|receber)\|/.test(k)) novas[k] = classe;
    else novas[`pagar|${codigoNatureza(k) || k}`] = classe;
  }
  return novas;
}

/**
 * Sugere o vínculo prefixo → produtor quando o nome da filial contém o primeiro nome do
 * produtor (registro 0000). É só um ponto de partida: a pessoa confere na tela.
 */
export function sugerirVinculos(
  titulos: readonly TituloProtheus[],
  produtores: readonly { cpf: string; nome: string }[],
): Record<string, Participacao[]> {
  const nomesPorPrefixo = new Map<string, Set<string>>();
  for (const t of titulos) {
    const s = nomesPorPrefixo.get(t.prefixo) ?? new Set<string>();
    s.add(normalizar(t.nomeFilial));
    nomesPorPrefixo.set(t.prefixo, s);
  }
  const sugestao: Record<string, Participacao[]> = {};
  for (const [prefixo, nomes] of nomesPorPrefixo) {
    const achados = produtores.filter((p) => {
      const primeiro = normalizar(p.nome).split(/\s+/)[0] ?? '';
      return primeiro.length >= 3 && [...nomes].some((n) => new RegExp(`\\b${primeiro}\\b`).test(n));
    });
    if (achados.length === 1) sugestao[prefixo] = [{ cpf: achados[0]!.cpf, percentual: 10000 }];
  }
  return sugestao;
}

// ---------------------------------------------------------------------------
// Distribuição dos títulos por CPF e por mês
// ---------------------------------------------------------------------------

export type ClasseParcela = 'receita' | 'despesa' | 'fora-entrada' | 'fora-saida';

/** A parte de um título que cabe a um CPF, já no mês em que entra no caixa. */
export interface ParcelaTitulo {
  titulo: TituloProtheus;
  cpf: string;
  percentual: number;
  valor: Centavos;
  /** Mês ("AAAA-MM") em que entra na projeção. */
  mes: string;
  atrasado: boolean;
  /** Dias de atraso na data de referência (0 se não está vencido). */
  diasAtraso: number;
  provisao: boolean;
  classe: ClasseParcela;
  /** Título de filial fora do livro caixa (só entra se a pessoa ligar a simulação). */
  filialFora: boolean;
  /** Recebimento com histórico que sugere receita não rural (arrendamento, terra, imobilizado). */
  alertaReceita: string | null;
  /** Despesa que a pessoa marcou para pagar antes do vencimento (simulação de antecipação). */
  antecipado: boolean;
}

/** Identifica o título dentro da exportação (lado + linha da planilha), para marcar antecipações. */
export const chaveTitulo = (t: TituloProtheus): string => `${t.lado}|${t.linha}`;

export interface OpcoesDistribuicao {
  /** Títulos a pagar (chaveTitulo) que a pessoa quer simular pagando antes. */
  antecipar?: ReadonlySet<string>;
  /** Mês para onde vão os antecipados (ex.: dezembro do ano planejado). */
  mesAntecipacao?: string;
}

export interface Distribuicao {
  parcelas: ParcelaTitulo[];
  /** Prefixos sem produtor vinculado (tratados como empresa): quantidade e saldo. */
  semVinculo: { prefixo: string; quantidade: number; saldo: Centavos; exemplo: string }[];
  /** Títulos das filiais fora do livro caixa. */
  filiaisFora: { filial: string; nome: string; quantidade: number; saldo: Centavos }[];
  /** Adiantamentos/créditos que não entram (PA, RA, NCC, NDF). */
  compensacoes: TituloProtheus[];
  /** Mês em que a projeção começa (atrasados entram aqui). */
  inicioProjecao: string;
}

const dias = (de: string, ate: string): number => Math.round((Date.parse(ate) - Date.parse(de)) / 86_400_000);

/**
 * @param hoje data de referência "AAAA-MM-DD" (normalmente a data da exportação/hoje)
 * A projeção começa SEMPRE no mês da data de referência. Se o LCDPR também cobre esse mês (prévia
 * gerada até 31/12, por exemplo), o mês é "misto" em projetarCaixa: o que já foi pago está no LCDPR e o
 * que está em aberto, no Protheus, sem contar duas vezes. Meses entre o fim do LCDPR e a data de
 * referência ficam "sem dados".
 */
export function distribuirTitulos(
  titulos: readonly TituloProtheus[],
  cfg: ConfigProjecao,
  hoje: string,
  opcoes: OpcoesDistribuicao = {},
): Distribuicao {
  const inicioProjecao = hoje.slice(0, 7);
  const antecipar = opcoes.antecipar ?? new Set<string>();
  const mesAntecipacao = opcoes.mesAntecipacao && opcoes.mesAntecipacao >= inicioProjecao ? opcoes.mesAntecipacao : inicioProjecao;
  const fora = new Set(cfg.filiaisFora);
  const clientesFora = new Set(cfg.clientesFora);
  const parcelas: ParcelaTitulo[] = [];
  const semVinculo = new Map<string, { prefixo: string; quantidade: number; saldo: Centavos; exemplo: string }>();
  const filiaisFora = new Map<string, { filial: string; nome: string; quantidade: number; saldo: Centavos }>();
  const compensacoes: TituloProtheus[] = [];

  for (const t of titulos) {
    if (t.situacao === 'compensacao') {
      compensacoes.push(t);
      continue;
    }
    // Filial fora do livro caixa: entra no resumo e segue como parcela marcada, para a
    // pessoa poder simular com ela (chave "incluirFiliaisFora"); por padrão não soma.
    const filialFora = fora.has(t.filial);
    if (filialFora) {
      const f = filiaisFora.get(t.filial) ?? { filial: t.filial, nome: t.nomeFilial, quantidade: 0, saldo: 0 };
      f.quantidade++;
      f.saldo += t.lado === 'receber' ? t.saldo : -t.saldo;
      filiaisFora.set(t.filial, f);
    }
    const vinculos = (cfg.vinculos[t.prefixo] ?? []).filter((v) => v.cpf && v.percentual > 0);
    if (vinculos.length === 0) {
      if (filialFora) continue;
      const s = semVinculo.get(t.prefixo) ?? { prefixo: t.prefixo, quantidade: 0, saldo: 0, exemplo: `${t.filial} - ${t.nomeFilial}` };
      s.quantidade++;
      s.saldo += t.lado === 'receber' ? t.saldo : -t.saldo;
      semVinculo.set(t.prefixo, s);
      continue;
    }

    const atrasado = t.vencimento < hoje;
    const mesVenc = t.vencimento.slice(0, 7);
    let mes = atrasado || mesVenc < inicioProjecao ? inicioProjecao : mesVenc;
    // Antecipação simulada: só despesa (a pagar) com vencimento DEPOIS do mês escolhido.
    const antecipado = t.lado === 'pagar' && antecipar.has(chaveTitulo(t)) && mes > mesAntecipacao;
    if (antecipado) mes = mesAntecipacao;
    const classe: ClasseParcela =
      t.lado === 'receber'
        ? clientesFora.has(t.participante) || classeNatureza(cfg, 'receber', t.natureza) === 'fora' ? 'fora-entrada' : 'receita'
        : classeNatureza(cfg, 'pagar', t.natureza) === 'fora' ? 'fora-saida' : 'despesa';
    const alerta = classe === 'receita' ? receitaNaoRural(t.historico) : null;

    // Divide pelo percentual; o último condômino fica com o arredondamento (soma exata).
    const somaPct = vinculos.reduce((s, v) => s + v.percentual, 0);
    const totalDividido = Math.round((t.saldo * Math.min(somaPct, 10000)) / 10000);
    let restante = totalDividido;
    vinculos.forEach((v, i) => {
      const valor = i === vinculos.length - 1 ? restante : Math.round((t.saldo * v.percentual) / 10000);
      restante -= valor;
      parcelas.push({
        titulo: t,
        cpf: v.cpf,
        percentual: v.percentual,
        valor,
        mes,
        atrasado,
        diasAtraso: atrasado ? dias(t.vencimento, hoje) : 0,
        provisao: t.situacao === 'provisao',
        classe,
        filialFora,
        alertaReceita: alerta ? alerta.regra : null,
        antecipado,
      });
    });
  }
  return {
    parcelas,
    semVinculo: [...semVinculo.values()].sort((a, b) => a.prefixo.localeCompare(b.prefixo)),
    filiaisFora: [...filiaisFora.values()].sort((a, b) => a.filial.localeCompare(b.filial)),
    compensacoes,
    inicioProjecao,
  };
}

/** A parcela entra na soma da projeção com as chaves atuais? */
export function parcelaConta(p: ParcelaTitulo, cfg: ConfigProjecao): boolean {
  if (p.filialFora && !cfg.incluirFiliaisFora) return false;
  if (p.provisao && !cfg.incluirProvisoes) return false;
  if (p.atrasado && !cfg.incluirAtrasados) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Caixa mês a mês
// ---------------------------------------------------------------------------

/** misto = mês coberto pelo LCDPR e também pela projeção (pago no LCDPR + em aberto no Protheus). */
export type TipoMes = 'realizado' | 'misto' | 'sem-dados' | 'projetado';

export interface MesProjecao {
  mes: string;
  tipo: TipoMes;
  /** Receita e despesa rural (realizado do LCDPR ou previsto confirmado). */
  receitas: Centavos;
  despesas: Centavos;
  /** Provisões (PR) do mês: mostradas sempre; somadas ao saldo só se a chave estiver ligada. */
  provReceitas: Centavos;
  provDespesas: Centavos;
  /** Entradas e saídas fora do resultado (empréstimos, aplicações, clientes fora). */
  foraEntradas: Centavos;
  foraSaidas: Centavos;
  /** Parte de receitas/despesas que é título atrasado (já incluída nos totais, se a chave estiver ligada). */
  atrasadosReceber: Centavos;
  atrasadosPagar: Centavos;
  /** Caixa da atividade rural acumulado desde zero no primeiro mês. */
  saldoAtividade: Centavos;
  /** Caixa acumulado somando também o que está fora do resultado. */
  saldoTotal: Centavos;
}

export interface ProjecaoCaixa {
  meses: MesProjecao[];
  avisos: string[];
}

/** Último mês coberto pelo LCDPR desses arquivos (data final do 0000). */
export function fimDoLcdpr(arquivos: readonly ArquivoLcdpr[]): string | null {
  const fins = arquivos.map((a) => a.abertura?.dtFin?.iso.slice(0, 7) ?? (a.anoBase ? chaveMes(a.anoBase, 12) : null)).filter((x): x is string => !!x);
  return fins.sort().at(-1) ?? null;
}

/** Data ("AAAA-MM-DD") do último lançamento dos arquivos: até onde o LCDPR tem movimento de fato. */
export function ultimoLancamento(arquivos: readonly ArquivoLcdpr[]): string | null {
  let ultimo: string | null = null;
  for (const a of arquivos) for (const l of a.lancamentos) if (!ultimo || l.data.iso > ultimo) ultimo = l.data.iso;
  return ultimo;
}

/**
 * Caixa mês a mês de `ano` (janeiro) até o último mês com título (no máximo dezembro do ano seguinte).
 * Realizado = LCDPR; projetado = parcelas que contam com as chaves atuais.
 */
export function projetarCaixa(
  arquivos: readonly ArquivoLcdpr[],
  dist: Distribuicao,
  cfg: ConfigProjecao,
  ano: number,
): ProjecaoCaixa {
  const fim = fimDoLcdpr(arquivos);
  const ultimoTitulo = dist.parcelas.map((p) => p.mes).sort().at(-1);
  const limite = chaveMes(ano + 1, 12);
  let ultimoMes = chaveMes(ano, 12);
  if (ultimoTitulo && ultimoTitulo > ultimoMes) ultimoMes = ultimoTitulo > limite ? limite : ultimoTitulo;
  const meses = mesesEntre(chaveMes(ano, 1), ultimoMes);

  const lancamentos: Lancamento[] = arquivos.flatMap((a) => a.lancamentos);
  const realizadoPorMes = new Map<string, { receitas: Centavos; despesas: Centavos; caixa: Centavos }>();
  for (const l of lancamentos) {
    const m = l.data.iso.slice(0, 7);
    const r = realizadoPorMes.get(m) ?? { receitas: 0, despesas: 0, caixa: 0 };
    r.receitas += valorReceita(l);
    r.despesas += valorDespesa(l);
    r.caixa += l.entrada - l.saida;
    realizadoPorMes.set(m, r);
  }

  const avisos: string[] = [];
  let saldoAtividade = 0;
  let saldoTotal = 0;
  const lista: MesProjecao[] = meses.map((mes) => {
    const noLcdpr = !!fim && mes <= fim;
    const naProjecao = mes >= dist.inicioProjecao;
    const tipo: TipoMes = noLcdpr ? (naProjecao ? 'misto' : 'realizado') : naProjecao ? 'projetado' : 'sem-dados';
    const m: MesProjecao = {
      mes, tipo, receitas: 0, despesas: 0, provReceitas: 0, provDespesas: 0, foraEntradas: 0, foraSaidas: 0,
      atrasadosReceber: 0, atrasadosPagar: 0, saldoAtividade: 0, saldoTotal: 0,
    };
    let caixaAtividade = 0;
    let realizadoRec = 0;
    let realizadoDesp = 0;
    if (noLcdpr) {
      const r = realizadoPorMes.get(mes);
      if (r) {
        realizadoRec = r.receitas;
        realizadoDesp = r.despesas;
        caixaAtividade = r.caixa;
      }
    }
    if (naProjecao) {
      for (const p of dist.parcelas) {
        if (p.mes !== mes) continue;
        if (p.filialFora && !cfg.incluirFiliaisFora) continue;
        if (p.provisao) {
          if (p.classe === 'receita') m.provReceitas += p.valor;
          if (p.classe === 'despesa') m.provDespesas += p.valor;
          if (!cfg.incluirProvisoes) continue;
        }
        if (p.atrasado && !cfg.incluirAtrasados) continue;
        if (p.provisao) {
          // Provisão ligada: soma ao caixa, mas continua visível na sua própria linha.
          if (p.classe === 'receita') caixaAtividade += p.valor;
          else if (p.classe === 'despesa') caixaAtividade -= p.valor;
          else if (p.classe === 'fora-entrada') m.foraEntradas += p.valor;
          else m.foraSaidas += p.valor;
          continue;
        }
        if (p.classe === 'receita') m.receitas += p.valor;
        else if (p.classe === 'despesa') m.despesas += p.valor;
        else if (p.classe === 'fora-entrada') m.foraEntradas += p.valor;
        else m.foraSaidas += p.valor;
        if (p.atrasado && p.classe === 'receita') m.atrasadosReceber += p.valor;
        if (p.atrasado && p.classe === 'despesa') m.atrasadosPagar += p.valor;
      }
      caixaAtividade += m.receitas - m.despesas;
    }
    m.receitas += realizadoRec;
    m.despesas += realizadoDesp;
    saldoAtividade += caixaAtividade;
    saldoTotal += caixaAtividade + m.foraEntradas - m.foraSaidas;
    m.saldoAtividade = saldoAtividade;
    m.saldoTotal = saldoTotal;
    return m;
  });

  const lacuna = lista.filter((m) => m.tipo === 'sem-dados').map((m) => m.mes);
  if (lacuna.length) {
    avisos.push(
      `Sem dados em ${lacuna.map(mesExtenso).join(', ')}: o LCDPR termina antes e a exportação do Protheus só traz títulos em aberto. O que foi pago ou recebido nesse intervalo não aparece. Carregue o LCDPR até o mês anterior à exportação.`,
    );
  }
  if (!fim) avisos.push('Nenhum LCDPR carregado para esse produtor: a projeção mostra só os títulos do Protheus.');
  const depois = dist.parcelas.filter((p) => p.mes > limite);
  if (depois.length) avisos.push(`${depois.length} parcela(s) vencem depois de ${mesExtenso(limite)} e ficaram fora do gráfico.`);
  return { meses: lista, avisos };
}

const NOMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const mesExtenso = (m: string): string => `${NOMES[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;

// ---------------------------------------------------------------------------
// IRPF projetado por CPF
// ---------------------------------------------------------------------------

export interface IrpfProjetado {
  cpf: string;
  nome: string;
  ano: number;
  realizado: { receitas: Centavos; despesas: Centavos };
  previsto: { receitas: Centavos; despesas: Centavos };
  /** Provisões do ano (mostradas à parte; somadas só com a chave ligada). */
  provisoes: { receitas: Centavos; despesas: Centavos };
  /** As provisões já estão somadas no previsto (chave ligada)? */
  provisoesIncluidas: boolean;
  /** Mês final do LCDPR usado como realizado. */
  realizadoAte: string | null;
  /** Ajustes após análise do Livro Caixa (mesmos do Planejamento IRPF), já somados na `entrada`. */
  ajustes: EfeitoAjustes & { limitado: boolean };
  entrada: EntradaIrpf;
  irpf: ResultadoIrpf;
  /** Despesa a mais (paga até 31/12) que faz o resultado real empatar com os 20%. */
  equilibrio: Centavos;
  /** Despesas rurais já lançadas no Protheus com vencimento em jan/fev do ano seguinte. */
  despesasProximoAno: Centavos;
  /** Receitas com vencimento em dezembro (se recebidas em janeiro, viram receita do ano seguinte). */
  receitasDezembro: Centavos;
  tabela: { anoTabela: number; exata: boolean };
}

/**
 * IRPF do ano civil de UM CPF: realizado do LCDPR + previsto dos títulos até 31/12.
 * O prejuízo a compensar segue a mesma regra do Planejamento IRPF (encadeado pelos anos carregados).
 */
export function irpfProjetado(
  arquivosDoCpf: readonly ArquivoLcdpr[],
  parcelasDoCpf: readonly ParcelaTitulo[],
  cfg: ConfigProjecao,
  ano: number,
  cpf: string,
  nome: string,
  prejuizoInicial = 0,
  ajustes: readonly AjusteLivroCaixa[] = [],
): IrpfProjetado {
  const plano = planejarProdutor(arquivosDoCpf, ano, { prejuizoInicial, usarProjecao: false, ajustes });
  const realizado = plano ? { receitas: plano.realizado.receitas, despesas: plano.realizado.despesas } : { receitas: 0, despesas: 0 };
  const prejuizoAnterior = plano ? plano.prejuizo.saldoNoInicio : Math.max(0, prejuizoInicial);
  const doAno = arquivosDoCpf.filter((a) => a.anoBase === ano);
  const realizadoAte = fimDoLcdpr(doAno);

  const previsto = { receitas: 0, despesas: 0 };
  const provisoes = { receitas: 0, despesas: 0 };
  let despesasProximoAno = 0;
  let receitasDezembro = 0;
  for (const p of parcelasDoCpf) {
    const anoParcela = Number(p.mes.slice(0, 4));
    if (p.provisao && anoParcela === ano && (!p.filialFora || cfg.incluirFiliaisFora)) {
      if (p.classe === 'receita') provisoes.receitas += p.valor;
      if (p.classe === 'despesa') provisoes.despesas += p.valor;
    }
    if (!parcelaConta(p, cfg)) continue;
    if (anoParcela === ano) {
      if (p.classe === 'receita') previsto.receitas += p.valor;
      if (p.classe === 'despesa') previsto.despesas += p.valor;
      if (p.classe === 'receita' && p.mes === chaveMes(ano, 12)) receitasDezembro += p.valor;
    } else if (p.classe === 'despesa' && (p.mes === chaveMes(ano + 1, 1) || p.mes === chaveMes(ano + 1, 2))) {
      despesasProximoAno += p.valor;
    }
  }
  // Ajustes após análise: corrigem a base do imposto (realizado + previsto), nunca o caixa.
  const ef = efeitoAjustes(ajustes, cpf, ano);
  const aj = aplicarAjustes({ receitaBruta: realizado.receitas + previsto.receitas, despesas: realizado.despesas + previsto.despesas }, ef);
  const entrada: EntradaIrpf = {
    receitaBruta: aj.receitaBruta,
    despesas: aj.despesas,
    prejuizoAnterior,
    ano,
  };
  const { anoTabela, exata } = tabelaDoAno(ano);
  return {
    cpf,
    nome,
    ano,
    realizado,
    previsto,
    provisoes,
    provisoesIncluidas: cfg.incluirProvisoes,
    realizadoAte,
    ajustes: { ...ef, limitado: aj.limitado },
    entrada,
    irpf: calcularIrpf(entrada),
    equilibrio: pontoEquilibrio(entrada),
    despesasProximoAno,
    receitasDezembro,
    tabela: { anoTabela, exata },
  };
}

// ---------------------------------------------------------------------------
// Títulos atrasados que talvez já tenham sido pagos/recebidos (conferência)
// ---------------------------------------------------------------------------

export interface PossivelBaixa {
  parcela: ParcelaTitulo;
  lancamento: Lancamento;
}

/**
 * Para cada título atrasado, procura no LCDPR do mesmo CPF um lançamento do mesmo lado
 * (pagamento ou recebimento) com o MESMO valor (saldo ou valor original, na parte do CPF)
 * até 45 dias antes ou depois do vencimento. Achou = talvez pago/recebido sem baixa no
 * Protheus (contaria em dobro na projeção). É só um sinal para conferir.
 */
export function possiveisBaixas(parcelas: readonly ParcelaTitulo[], arquivosPorCpf: ReadonlyMap<string, readonly ArquivoLcdpr[]>): PossivelBaixa[] {
  const achados: PossivelBaixa[] = [];
  const usados = new Set<Lancamento>();
  for (const p of parcelas) {
    if (!p.atrasado) continue;
    const valores = new Set([p.valor, Math.round((p.titulo.valorOriginal * p.percentual) / 10000)]);
    const receber = p.titulo.lado === 'receber';
    for (const a of arquivosPorCpf.get(p.cpf) ?? []) {
      const l = a.lancamentos.find((x) => {
        if (usados.has(x)) return false;
        const valor = receber ? (x.tipoLanc === '2' ? 0 : x.entrada) : x.tipoLanc === '2' ? x.saida : 0;
        return valor > 0 && valores.has(valor) && Math.abs(dias(p.titulo.vencimento, x.data.iso)) <= 45;
      });
      if (l) {
        usados.add(l);
        achados.push({ parcela: p, lancamento: l });
        break;
      }
    }
  }
  return achados;
}

