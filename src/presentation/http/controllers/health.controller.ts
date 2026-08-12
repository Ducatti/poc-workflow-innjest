import type { VerificarProntidaoUseCase } from '../../../application/use-cases/verificar-prontidao.usecase.js'
import { apresentarProntidao } from '../presenters/integracao.presenter.js'
import type { ProntidaoResponse } from '../schemas/integracao.schemas.js'

export interface ProntidaoHttp {
  statusCode: 200 | 503
  body: ProntidaoResponse
}

/**
 * Readiness.
 *
 * Devolve o status como dado em vez de escrever na resposta, para o controller
 * continuar sem `FastifyReply`. A rota é quem faz `reply.status(...)`.
 *
 * 503 e não 500: dependência fora do ar não é erro da aplicação, e a distinção
 * importa para quem lê o alerta às 3 da manhã.
 */
export class HealthController {
  constructor(private readonly verificarProntidao: VerificarProntidaoUseCase) {}

  async prontidao(): Promise<ProntidaoHttp> {
    const prontidao = await this.verificarProntidao.execute()

    return {
      statusCode: prontidao.pronto ? 200 : 503,
      body: apresentarProntidao(prontidao),
    }
  }
}
