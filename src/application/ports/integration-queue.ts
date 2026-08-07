import type { CreateArtigoInput } from '../../domain/entities/artigo.js'
import type { CreatePrecoInput } from '../../domain/entities/preco.js'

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

export interface IntegrationQueue {
  enfileirarProdutos(input: EnfileirarProdutosInput): Promise<{ eventId: string }>
  enfileirarPrecos(input: EnfileirarPrecosInput): Promise<{ eventId: string }>
}
