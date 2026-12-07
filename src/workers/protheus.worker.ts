/**
 * WEB WORKER da planilha do Protheus: abre o .xlsx e transforma as linhas em títulos
 * em segundo plano (uma exportação de contas a receber pode ter dezenas de milhares de
 * linhas). Roda no próprio navegador: a planilha não sai do computador.
 */
import { interpretarExportacao, type ExportacaoProtheus } from '../protheus/titulos';
import { lerPrimeiraAba } from '../protheus/xlsx';

export interface PedidoProtheus {
  id: number;
  bytes: ArrayBuffer;
}

export type RespostaProtheus = { id: number; ok: true; exportacao: ExportacaoProtheus } | { id: number; ok: false; erro: string };

self.onmessage = async (evento: MessageEvent<PedidoProtheus>) => {
  const { id, bytes } = evento.data;
  let resposta: RespostaProtheus;
  try {
    resposta = { id, ok: true, exportacao: interpretarExportacao(await lerPrimeiraAba(new Uint8Array(bytes))) };
  } catch (e) {
    resposta = { id, ok: false, erro: e instanceof Error ? e.message : String(e) };
  }
  self.postMessage(resposta);
};
