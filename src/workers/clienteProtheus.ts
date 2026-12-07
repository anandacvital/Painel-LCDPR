/**
 * Lado da TELA da leitura da planilha do Protheus (ver protheus.worker.ts).
 * O Worker só é criado na primeira planilha: quem não usa a projeção não paga nada.
 */
import type { ExportacaoProtheus } from '../protheus/titulos';
import type { PedidoProtheus, RespostaProtheus } from './protheus.worker';

let worker: Worker | null = null;
let proximoId = 1;
const pendentes = new Map<number, { resolver: (r: ExportacaoProtheus) => void; rejeitar: (e: Error) => void }>();

function obterWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./protheus.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev: MessageEvent<RespostaProtheus>) => {
    const r = ev.data;
    const p = pendentes.get(r.id);
    if (!p) return;
    pendentes.delete(r.id);
    if (r.ok) p.resolver(r.exportacao);
    else p.rejeitar(new Error(r.erro));
  };
  worker.onerror = (ev) => {
    for (const p of pendentes.values()) p.rejeitar(new Error(ev.message || 'Falha ao ler a planilha.'));
    pendentes.clear();
  };
  return worker;
}

export async function lerPlanilhaProtheus(arquivo: File): Promise<ExportacaoProtheus> {
  const bytes = await arquivo.arrayBuffer();
  const id = proximoId++;
  return new Promise((resolver, rejeitar) => {
    pendentes.set(id, { resolver, rejeitar });
    const pedido: PedidoProtheus = { id, bytes };
    obterWorker().postMessage(pedido, [bytes]);
  });
}
