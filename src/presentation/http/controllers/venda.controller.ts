import type { EnfileirarVendaUseCase } from '../../../application/use-cases/enfileirar-venda.usecase.js'
import type { RegistrarRetornoFiscalUseCase } from '../../../application/use-cases/registrar-retorno-fiscal.usecase.js'
import {
  apresentarRetornoFiscalAceito,
  apresentarVendaAceita,
} from '../presenters/venda.presenter.js'
import type {
  RetornoFiscalAceito,
  RetornoFiscalBody,
  VendaAceita,
  VendaBody,
} from '../schemas/venda.schemas.js'

/**
 * As duas pontas do workflow de venda, do lado HTTP.
 *
 * `receberVenda` inicia a run; `receberRetornoFiscal` a **acorda**. Ficam no
 * mesmo controller porque são a mesma conversa vista dos dois lados — e porque
 * quem lê o segundo método precisa entender que ele não abre workflow nenhum.
 *
 * Como nos demais controllers: dados simples entram, DTO do contrato sai. Sem
 * `FastifyRequest`, sem `FastifyReply`. A checagem estrutural entre
 * `VendaPayloadDto` (do TypeBox) e `CreateVendaInput` (do domínio) acontece na
 * chamada ao use case: um schema que aceite payload que a factory não saiba ler
 * não compila.
 */
export class VendaController {
  constructor(
    private readonly enfileirarVenda: EnfileirarVendaUseCase,
    private readonly registrarRetornoFiscal: RegistrarRetornoFiscalUseCase
  ) {}

  async receberVenda(body: VendaBody): Promise<VendaAceita> {
    const saida = await this.enfileirarVenda.execute({
      requestId: body.requestId,
      callbackUrl: body.callbackUrl,
      venda: body.payload,
    })

    return apresentarVendaAceita(saida)
  }

  async receberRetornoFiscal(
    body: RetornoFiscalBody
  ): Promise<RetornoFiscalAceito> {
    const saida = await this.registrarRetornoFiscal.execute({ nota: body })

    return apresentarRetornoFiscalAceito(saida)
  }
}
