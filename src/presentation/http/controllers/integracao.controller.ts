import type { EnfileirarIntegracaoPrecosUseCase } from '../../../application/use-cases/enfileirar-integracao-precos.usecase.js'
import type { EnfileirarIntegracaoProdutosUseCase } from '../../../application/use-cases/enfileirar-integracao-produtos.usecase.js'
import {
  apresentarPrecosAceitos,
  apresentarProdutosAceitos,
} from '../presenters/integracao.presenter.js'
import type {
  IntegracaoPrecosAceita,
  IntegracaoPrecosBody,
  IntegracaoProdutosAceita,
  IntegracaoProdutosBody,
} from '../schemas/integracao.schemas.js'

/**
 * Recebe dados simples, devolve o DTO do contrato. Sem `FastifyRequest` e sem
 * `FastifyReply` — testar é chamar o método com um objeto.
 *
 * É aqui que o contrato HTTP encontra o domínio: `body.payload` é
 * `ArtigoPayloadDto[]` (derivado do TypeBox) e o use case espera
 * `CreateArtigoInput[]` (do domínio). Os dois são checados estruturalmente nesta
 * chamada, então um schema que aceite payload que a factory não saiba ler não
 * compila.
 */
export class IntegracaoController {
  constructor(
    private readonly enfileirarProdutos: EnfileirarIntegracaoProdutosUseCase,
    private readonly enfileirarPrecos: EnfileirarIntegracaoPrecosUseCase
  ) {}

  async receberProdutos(
    body: IntegracaoProdutosBody
  ): Promise<IntegracaoProdutosAceita> {
    const saida = await this.enfileirarProdutos.execute({
      requestId: body.requestId,
      callbackUrl: body.callbackUrl,
      artigos: body.payload,
    })

    return apresentarProdutosAceitos(saida)
  }

  async receberPrecos(
    body: IntegracaoPrecosBody
  ): Promise<IntegracaoPrecosAceita> {
    const saida = await this.enfileirarPrecos.execute({
      requestId: body.requestId,
      callbackUrl: body.callbackUrl,
      precos: body.payload,
    })

    return apresentarPrecosAceitos(saida)
  }
}
