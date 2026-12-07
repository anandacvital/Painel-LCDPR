/**
 * WEB WORKER da planilha do Protheus: abre o .xlsx e transforma as linhas em títulos
 * em segundo plano (uma exportação de contas a receber pode ter dezenas de milhares de
 * linhas). Roda no próprio navegador: a planilha não sai do computador.
 */
import { ehCadastroNaturezas, interpretarCadastroNaturezas, type CadastroNaturezas } from '../protheus/naturezas';
import { interpretarExportacao, type ExportacaoProtheus } from '../protheus/titulos';
import { lerPrimeiraAba } from '../protheus/xlsx';

export interface PedidoProtheus {
  id: number;
  bytes: ArrayBuffer;
}

/** A planilha pode ser títulos (pagar/receber) ou o cadastro de naturezas: o worker reconhece pelo cabeçalho. */
export type PlanilhaProtheus = { tipo: 'titulos'; exportacao: ExportacaoProtheus } | { tipo: 'naturezas'; cadastro: CadastroNaturezas };

export type RespostaProtheus = { id: number; ok: true; planilha: PlanilhaProtheus } | { id: number; ok: false; erro: string };

self.onmessage = async (evento: MessageEvent<PedidoProtheus>) => {
  const { id, bytes } = evento.data;
  let resposta: RespostaProtheus;
  try {
    const linhas = await lerPrimeiraAba(new Uint8Array(bytes));
    const planilha: PlanilhaProtheus = ehCadastroNaturezas(linhas)
      ? { tipo: 'naturezas', cadastro: interpretarCadastroNaturezas(linhas) }
      : { tipo: 'titulos', exportacao: interpretarExportacao(linhas) };
    resposta = { id, ok: true, planilha };
  } catch (e) {
    resposta = { id, ok: false, erro: e instanceof Error ? e.message : String(e) };
  }
  self.postMessage(resposta);
};
