import type { RelatorioFalhas } from '../../domain/entities/integracao-resultado.js'

/**
 * Port: notificar o cliente sobre falhas na integração.
 *
 * A URL chega por parâmetro, não por configuração: ela vem no envelope de cada
 * requisição, então cada run sabe para onde reportar. Isso é o que torna o
 * cenário multi-tenant trivial e o que mantém o adaptador sem estado.
 */
export interface ClientCallbackGateway {
  notificarFalhas(callbackUrl: string, relatorio: RelatorioFalhas): Promise<void>
}
