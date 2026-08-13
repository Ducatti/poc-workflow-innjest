import type {
  EmissorFiscalGateway,
  SolicitacaoAceita,
} from '../../application/ports/emissor-fiscal.gateway.js'
import type { Logger } from '../../application/ports/logger.js'
import type { Venda } from '../../domain/entities/venda.js'
import { ERROS_DO_EMISSOR, postJsonComResposta } from './fetch-json.js'
import { paraEmissaoRequest } from './mappers/emissor-request.mapper.js'

export const ROTA_EMISSAO = '/api/nfe/emitir'

export interface EmissorFiscalConfig {
  readonly baseUrl: string
  readonly apiKey: string
  readonly timeoutMs: number
  /**
   * URL desta aplicação para onde o emissor devolve o veredito. Vai no corpo de
   * cada solicitação em vez de ficar configurada no emissor: assim subir uma
   * segunda instância (staging, réplica) não exige mexer no serviço fiscal.
   */
  readonly retornoUrl: string
}

interface AceiteDoEmissor {
  Protocolo?: string
}

/**
 * Adaptador HTTP do emissor de documento fiscal.
 *
 * Devolve quando o emissor **aceitou** a solicitação, não quando a SEFAZ
 * autorizou — o veredito chega depois, por webhook, e reacorda a run suspensa.
 * Ver o port para o porquê.
 */
export class EmissorFiscalHttpGateway implements EmissorFiscalGateway {
  constructor(
    private readonly config: EmissorFiscalConfig,
    private readonly logger: Logger,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async solicitarEmissao(venda: Venda): Promise<SolicitacaoAceita> {
    const url = `${this.config.baseUrl}${ROTA_EMISSAO}`

    this.logger.debug('Solicitando emissão de documento fiscal', {
      vendaId: venda.vendaId,
      itens: venda.itens.length,
    })

    // A API key só existe no header. Nunca em log nem em mensagem de erro:
    // mensagem de erro vira corpo de callback, e callback vai para fora.
    const aceite = await postJsonComResposta<AceiteDoEmissor>({
      url,
      body: paraEmissaoRequest(venda, this.config.retornoUrl),
      timeoutMs: this.config.timeoutMs,
      erros: ERROS_DO_EMISSOR,
      headers: { 'x-api-key': this.config.apiKey },
      fetchImpl: this.fetchImpl,
    })

    // Sem protocolo a solicitação continua válida — o emissor a aceitou. O
    // fallback deixa isso explícito no log em vez de virar `undefined`.
    return { protocolo: aceite?.Protocolo?.trim() || 'sem-protocolo' }
  }
}
