import type { CreateArtigoInput } from '../../domain/entities/artigo.js'
import type { CreateNotaFiscalInput } from '../../domain/entities/nota-fiscal.js'
import type { CreatePrecoInput } from '../../domain/entities/preco.js'
import type { CreateVendaInput } from '../../domain/entities/venda.js'

/**
 * Port: publicar a integração para execução assíncrona.
 *
 * A requisição HTTP só enfileira; quem executa é o motor de workflow, chamando
 * de volta o processo depois. É essa segunda travessia que faz o lote sobreviver
 * a um restart do container.
 *
 * O payload publicado é o shape do fio (`PascalCase`), não a entidade: o evento
 * carrega o que o cliente mandou, e a validação de domínio acontece no primeiro
 * passo do workflow. Assim um evento republicado meses depois é validado com as
 * regras de hoje.
 */

export interface EnfileirarProdutosInput {
  requestId: string
  callbackUrl: string
  artigos: readonly CreateArtigoInput[]
}

export interface EnfileirarPrecosInput {
  requestId: string
  callbackUrl: string
  precos: readonly CreatePrecoInput[]
}

export interface EnfileirarVendaInput {
  requestId: string
  callbackUrl: string
  venda: CreateVendaInput
}

/**
 * O retorno do autorizador fiscal, publicado como sinal.
 *
 * Não tem `callbackUrl` nem `requestId`: não inicia workflow nenhum. Ele
 * **acorda** uma run que já está suspensa, e a correlação é o `vendaId` — o
 * mesmo campo que o evento de gatilho carrega.
 */
export interface PublicarRetornoFiscalInput {
  vendaId: string
  nota: CreateNotaFiscalInput
}

export interface IntegrationQueue {
  enfileirarProdutos(input: EnfileirarProdutosInput): Promise<{ eventId: string }>
  enfileirarPrecos(input: EnfileirarPrecosInput): Promise<{ eventId: string }>
  enfileirarVenda(input: EnfileirarVendaInput): Promise<{ eventId: string }>
  publicarRetornoFiscal(
    input: PublicarRetornoFiscalInput
  ): Promise<{ eventId: string }>
}
