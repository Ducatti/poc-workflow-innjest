import type { Venda } from '../../domain/entities/venda.js'

/**
 * Port: solicitar a emissão de um documento fiscal.
 *
 * **Assíncrono por contrato.** O método devolve quando o emissor *aceitou* a
 * solicitação, não quando a SEFAZ autorizou — autorização leva de segundos a
 * minutos e depende de um terceiro que sai do ar. Segurar uma conexão HTTP
 * aberta por esse tempo é o desenho que a POC existe para não repetir: o
 * resultado volta como sinal externo, e a run fica suspensa até lá (ver
 * `StepRunner.waitFor`).
 *
 * Por isso o retorno não tem a nota. Tem só o protocolo de recebimento, que
 * serve para rastrear a solicitação no emissor quando a resposta nunca chega.
 */
export interface SolicitacaoAceita {
  /** Protocolo de **recebimento** do emissor — não é o protocolo de autorização. */
  readonly protocolo: string
}

export interface EmissorFiscalGateway {
  solicitarEmissao(venda: Venda): Promise<SolicitacaoAceita>
}
