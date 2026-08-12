import type { EnfileirarIntegracaoPrecosOutput } from '../../../application/use-cases/enfileirar-integracao-precos.usecase.js'
import type { EnfileirarIntegracaoProdutosOutput } from '../../../application/use-cases/enfileirar-integracao-produtos.usecase.js'
import type { Prontidao } from '../../../application/use-cases/verificar-prontidao.usecase.js'
import type {
  IntegracaoPrecosAceita,
  IntegracaoProdutosAceita,
  ProntidaoResponse,
} from '../schemas/integracao.schemas.js'

/**
 * Saída do use case → DTO do contrato HTTP.
 *
 * A camada existe para o formato de resposta não vazar para dentro: renomear
 * `artigos` para `totalArtigos` no JSON é mudança de uma linha aqui, e não toca
 * em use case nem em domínio.
 */

export function apresentarProdutosAceitos(
  saida: EnfileirarIntegracaoProdutosOutput
): IntegracaoProdutosAceita {
  return {
    data: {
      requestId: saida.requestId,
      eventId: saida.eventId,
      artigos: saida.artigos,
      skus: saida.skus,
    },
  }
}

export function apresentarPrecosAceitos(
  saida: EnfileirarIntegracaoPrecosOutput
): IntegracaoPrecosAceita {
  return {
    data: {
      requestId: saida.requestId,
      eventId: saida.eventId,
      precos: saida.precos,
    },
  }
}

export function apresentarProntidao(prontidao: Prontidao): ProntidaoResponse {
  return {
    status: prontidao.pronto ? 'ok' : 'degraded',
    checks: prontidao.checks,
  }
}
