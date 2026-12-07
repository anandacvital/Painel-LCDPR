/**
 * Leitor mínimo de arquivos ZIP, feito para abrir a planilha .xlsx exportada do Protheus.
 *
 * Por quê: um .xlsx é, por dentro, um arquivo ZIP com vários XML. Em vez de instalar uma
 * biblioteca de planilhas (as mais usadas têm versões antigas com falhas de segurança no
 * npm), lemos o ZIP com o que o próprio navegador já oferece: `DecompressionStream`
 * ("deflate-raw"). Tudo acontece na memória do navegador; nada é enviado.
 *
 * Como funciona um ZIP (só o que precisamos):
 * 1. No fim do arquivo há o "diretório central" com a lista de arquivos internos.
 * 2. Cada item da lista diz onde o arquivo começa, o tamanho e se está comprimido.
 * 3. Método 0 = guardado sem compressão; método 8 = comprimido (deflate).
 */

/** Assinaturas fixas do formato ZIP (números "mágicos" definidos pela especificação). */
const FIM_DIRETORIO = 0x06054b50;
const ITEM_DIRETORIO = 0x02014b50;
const CABECALHO_LOCAL = 0x04034b50;

export class ErroZip extends Error {}

/** Lê os nomes e o conteúdo (ainda em bytes) de todos os arquivos internos do ZIP. */
export async function lerZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const dados = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // O registro de fim fica nos últimos 22 bytes (+ até 64 KB de comentário opcional).
  let fim = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (dados.getUint32(i, true) === FIM_DIRETORIO) {
      fim = i;
      break;
    }
  }
  if (fim < 0) throw new ErroZip('O arquivo não é uma planilha .xlsx válida (não é um ZIP).');

  const quantidade = dados.getUint16(fim + 10, true);
  let pos = dados.getUint32(fim + 16, true);
  const decodificador = new TextDecoder('utf-8');
  const arquivos = new Map<string, Uint8Array>();

  for (let n = 0; n < quantidade; n++) {
    if (dados.getUint32(pos, true) !== ITEM_DIRETORIO) throw new ErroZip('Planilha .xlsx corrompida.');
    const metodo = dados.getUint16(pos + 10, true);
    const tamanhoComprimido = dados.getUint32(pos + 20, true);
    const tamNome = dados.getUint16(pos + 28, true);
    const tamExtra = dados.getUint16(pos + 30, true);
    const tamComentario = dados.getUint16(pos + 32, true);
    const inicioLocal = dados.getUint32(pos + 42, true);
    const nome = decodificador.decode(bytes.subarray(pos + 46, pos + 46 + tamNome));
    pos += 46 + tamNome + tamExtra + tamComentario;

    // O cabeçalho local tem seus próprios tamanhos de nome/extra antes dos dados.
    if (dados.getUint32(inicioLocal, true) !== CABECALHO_LOCAL) throw new ErroZip('Planilha .xlsx corrompida.');
    const inicioDados =
      inicioLocal + 30 + dados.getUint16(inicioLocal + 26, true) + dados.getUint16(inicioLocal + 28, true);
    const bruto = bytes.subarray(inicioDados, inicioDados + tamanhoComprimido);

    if (metodo === 0) arquivos.set(nome, bruto);
    else if (metodo === 8) arquivos.set(nome, await descomprimir(bruto));
    // Outros métodos não aparecem em planilhas do Excel/Protheus: o arquivo é ignorado.
  }
  return arquivos;
}

/** Descomprime "deflate" puro usando o recurso nativo do navegador (e do Node 22). */
async function descomprimir(bruto: Uint8Array): Promise<Uint8Array> {
  const fluxo = new Blob([bruto as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(fluxo).arrayBuffer());
}
