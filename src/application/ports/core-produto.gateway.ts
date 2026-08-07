import type { Artigo } from '../../domain/entities/artigo.js'
import type { Sku } from '../../domain/entities/sku.js'

/**
 * Port: integração de artigos e SKUs no core.
 *
 * Separado de [CorePrecoGateway](core-preco.gateway.ts) porque o use case de
 * preço não precisa saber que existe `integrarArtigo`. Um único adaptador
 * implementa os dois — a divisão é do consumidor, não do fornecedor.
 *
 * Ambos os métodos resolvem em `void`: o corpo de resposta do core não é usado
 * pela regra de negócio. O que importa é ter dado certo, e isso é expresso por
 * não lançar. Erro chega como `CoreIndisponivelError` (vale retentar) ou
 * `CoreRejeitouIntegracaoError` (não vale) — a tradução é do adaptador.
 */
export interface CoreProdutoGateway {
  integrarArtigo(artigo: Artigo): Promise<void>
  integrarSku(sku: Sku): Promise<void>
}
