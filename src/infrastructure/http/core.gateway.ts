import type { CorePrecoGateway } from '../../application/ports/core-preco.gateway.js'
import type { CoreProdutoGateway } from '../../application/ports/core-produto.gateway.js'
import type { Logger } from '../../application/ports/logger.js'
import type { Artigo } from '../../domain/entities/artigo.js'
import type { Preco } from '../../domain/entities/preco.js'
import type { Sku } from '../../domain/entities/sku.js'
import { ERROS_DO_CORE, postJson } from './fetch-json.js'
import {
  paraArtigoRequest,
  paraPrecoRequest,
  paraSkuRequest,
} from './mappers/core-request.mapper.js'

export const ROTA_ARTIGO = '/api/IntegracaoProduto/Artigo'
export const ROTA_SKU = '/api/IntegracaoProduto/SKU'
export const ROTA_PRECO = '/api/IntegracaoProduto/Preco'

export interface CoreGatewayConfig {
  readonly baseUrl: string
  readonly apiKey: string
  readonly timeoutMs: number
}

/**
 * Adaptador HTTP do core. Implementa os dois ports — a divisão em
 * `CoreProdutoGateway` e `CorePrecoGateway` é do consumidor, não daqui.
 *
 * O corpo de resposta de sucesso é ignorado de propósito: a regra de negócio não
 * usa nada dele, e parsear JSON que não se lê é uma forma barata de transformar
 * sucesso em erro.
 */
export class CoreHttpGateway implements CoreProdutoGateway, CorePrecoGateway {
  constructor(
    private readonly config: CoreGatewayConfig,
    private readonly logger: Logger,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async integrarArtigo(artigo: Artigo): Promise<void> {
    await this.enviar(ROTA_ARTIGO, paraArtigoRequest(artigo), {
      artigoSku: artigo.artigoSku,
    })
  }

  async integrarSku(sku: Sku): Promise<void> {
    await this.enviar(ROTA_SKU, paraSkuRequest(sku), {
      artigoSku: sku.artigoSku,
      sku: sku.sku,
    })
  }

  async integrarPreco(preco: Preco): Promise<void> {
    await this.enviar(ROTA_PRECO, paraPrecoRequest(preco), {
      chave: preco.chave,
    })
  }

  private async enviar(
    rota: string,
    body: unknown,
    contexto: Record<string, unknown>
  ): Promise<void> {
    const url = `${this.config.baseUrl}${rota}`
    this.logger.debug('Enviando ao core', { rota, ...contexto })

    // A API key só existe no header. Nunca em log nem em mensagem de erro:
    // mensagem de erro vira corpo de callback, e callback vai para fora.
    await postJson({
      url,
      body,
      timeoutMs: this.config.timeoutMs,
      erros: ERROS_DO_CORE,
      headers: { 'x-api-key': this.config.apiKey },
      fetchImpl: this.fetchImpl,
    })
  }
}
