import type { EnfileirarVendaOutput } from '../../../application/use-cases/enfileirar-venda.usecase.js'
import type { RegistrarRetornoFiscalOutput } from '../../../application/use-cases/registrar-retorno-fiscal.usecase.js'
import type {
  RetornoFiscalAceito,
  VendaAceita,
} from '../schemas/venda.schemas.js'

/** Saída do use case → DTO do contrato HTTP. Ver integracao.presenter.ts. */

export function apresentarVendaAceita(
  saida: EnfileirarVendaOutput
): VendaAceita {
  return {
    data: {
      requestId: saida.requestId,
      eventId: saida.eventId,
      vendaId: saida.vendaId,
      itens: saida.itens,
    },
  }
}

export function apresentarRetornoFiscalAceito(
  saida: RegistrarRetornoFiscalOutput
): RetornoFiscalAceito {
  return {
    data: {
      vendaId: saida.vendaId,
      status: saida.status,
      eventId: saida.eventId,
    },
  }
}
