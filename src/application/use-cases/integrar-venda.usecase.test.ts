import { describe, expect, it } from 'vitest'
import {
  BancoIndisponivelError,
  EstoqueInsuficienteError,
  SkuSemEstoqueError,
  VendaInvalidaError,
} from '../../domain/errors/domain.errors.js'
import {
  agoraFixo,
  CALLBACK_URL,
  createCallbackGatewaySpy,
  createEmissorFiscalGatewaySpy,
  createEstoqueRepositorySpy,
  createLoggerSpy,
  createStepRunnerSpy,
  createVendaRepositorySpy,
  type StepRunnerSpyOptions,
} from '../../test/fakes.js'
import {
  comNota,
  comVenda,
  NOTA_AUTORIZADA,
  NOTA_REJEITADA,
  VENDA_COMPLETA,
} from '../../test/payloads.js'
import {
  CORRELACAO_VENDA,
  IntegrarVendaUseCase,
  SINAL_RETORNO_FISCAL,
  STEP_AGUARDAR_NOTA,
  type IntegrarVendaInput,
} from './integrar-venda.usecase.js'

/**
 * Orquestração testada sem motor de workflow, sem banco e sem rede — que é o
 * ponto do port `StepRunner` (ADR-001).
 *
 * O retorno do autorizador é programado pelo `sinais` do spy: presente é a nota
 * que chegou, ausente é o prazo esgotado. Os dois caminhos custam a mesma linha
 * de teste, e o segundo é o que costuma não ser exercitado.
 */
function montar({
  nota = NOTA_AUTORIZADA,
  semRetorno = false,
  falhasDeEstoque = {},
  erroDoEmissor,
  erroDoBanco,
  prazo = '15m',
}: {
  nota?: unknown
  /** O autorizador nunca respondeu: `waitFor` devolve `null`. */
  semRetorno?: boolean
  falhasDeEstoque?: Record<string, Error>
  erroDoEmissor?: Error
  erroDoBanco?: Error
  prazo?: string
} = {}) {
  const vendas = createVendaRepositorySpy(erroDoBanco)
  const estoque = createEstoqueRepositorySpy(falhasDeEstoque)
  const emissor = createEmissorFiscalGatewaySpy(erroDoEmissor)
  const callback = createCallbackGatewaySpy()

  const sinais: StepRunnerSpyOptions['sinais'] = semRetorno
    ? {}
    : { [STEP_AGUARDAR_NOTA]: { vendaId: 'VENDA-2026-0001', nota } }

  const steps = createStepRunnerSpy({ sinais })

  const usecase = new IntegrarVendaUseCase(
    vendas,
    estoque,
    emissor,
    callback,
    createLoggerSpy(),
    agoraFixo,
    prazo
  )

  const entrada = (venda = VENDA_COMPLETA): IntegrarVendaInput => ({
    requestId: 'req-venda-1',
    callbackUrl: CALLBACK_URL,
    venda,
    runId: 'run-1',
  })

  return { vendas, estoque, emissor, callback, steps, usecase, entrada }
}

describe('IntegrarVendaUseCase — caminho feliz', () => {
  it('persiste, emite, aguarda e baixa o estoque, nessa ordem', async () => {
    const { usecase, steps, entrada } = montar()

    await usecase.execute(entrada(), steps)

    // A ordem não é arbitrária: a venda existe no banco antes de virar
    // documento fiscal, e o estoque só sai depois da autorização.
    expect(steps.ids).toEqual([
      'validar-venda',
      'persistir-venda',
      'solicitar-nota-fiscal',
      'aguardar-nota-fiscal',
      'registrar-nota-fiscal',
      'estoque:1:SKU-001-PRETO-M',
      'estoque:2:SKU-002-UNICO',
    ])
  })

  it('grava a venda com os totais derivados', async () => {
    const { usecase, steps, entrada, vendas } = montar()

    await usecase.execute(entrada(), steps)

    expect(vendas.salvas).toHaveLength(1)
    expect(vendas.salvas[0]).toMatchObject({
      vendaId: 'VENDA-2026-0001',
      valorTotal: 169.8,
    })
  })

  it('baixa a quantidade de cada item, identificada pelo NumeroItem', async () => {
    const { usecase, steps, entrada, estoque } = montar()

    await usecase.execute(entrada(), steps)

    expect(estoque.baixas).toEqual([
      {
        sku: 'SKU-001-PRETO-M',
        quantidade: 2,
        vendaId: 'VENDA-2026-0001',
        numeroItem: 1,
      },
      {
        sku: 'SKU-002-UNICO',
        quantidade: 1,
        vendaId: 'VENDA-2026-0001',
        numeroItem: 2,
      },
    ])
  })

  it('registra a nota autorizada e resume no resultado', async () => {
    const { usecase, steps, entrada, vendas } = montar()

    const resultado = await usecase.execute(entrada(), steps)

    expect(vendas.notas[0].chaveAcesso).toBe(
      '35260607870440001110650300000000021000001943'
    )
    expect(resultado).toMatchObject({
      tipo: 'VENDA',
      vendaId: 'VENDA-2026-0001',
      recebidos: 4,
      integrados: 4,
      falhas: [],
    })
    expect(resultado.notaFiscal).toContain('AUTORIZADA')
  })

  it('run sem falha não chama o callback', async () => {
    const { usecase, steps, entrada, callback } = montar()

    await usecase.execute(entrada(), steps)

    expect(callback.chamadas).toEqual([])
  })

  it('a espera é correlacionada pela chave da venda, com o prazo configurado', async () => {
    const { usecase, steps, entrada } = montar({ prazo: '30s' })

    await usecase.execute(entrada(), steps)

    // Sem a correlação, o retorno de uma venda acordaria a run de outra.
    expect(steps.esperas).toEqual([
      {
        id: 'aguardar-nota-fiscal',
        espera: {
          sinal: SINAL_RETORNO_FISCAL,
          correlacaoPor: CORRELACAO_VENDA,
          prazo: '30s',
        },
      },
    ])
  })
})

describe('IntegrarVendaUseCase — validação', () => {
  it('venda inválida aborta antes de tocar em banco ou emissor', async () => {
    const { usecase, steps, entrada, vendas, emissor } = montar()

    await expect(
      usecase.execute(entrada(comVenda({ Loja_Id: '' })), steps)
    ).rejects.toBeInstanceOf(VendaInvalidaError)

    expect(vendas.salvas).toEqual([])
    expect(emissor.solicitacoes).toEqual([])
    expect(steps.ids).toEqual(['validar-venda', 'callback-falhas'])
  })

  it('reporta a falha de validação no callback antes de abortar', async () => {
    const { usecase, steps, entrada, callback } = montar()

    await expect(
      usecase.execute(entrada(comVenda({ Loja_Id: '' })), steps)
    ).rejects.toThrow()

    expect(callback.chamadas).toHaveLength(1)
    expect(callback.chamadas[0].relatorio).toMatchObject({
      requestId: 'req-venda-1',
      runId: 'run-1',
      tipo: 'VENDA',
      status: 'FALHA',
      integrados: 0,
      falhas: [
        {
          tipo: 'VENDA',
          chave: 'VENDA-2026-0001',
          code: 'VENDA_INVALIDA',
          mensagem: 'Loja_Id é obrigatório',
        },
      ],
    })
  })
})

describe('IntegrarVendaUseCase — prazo esgotado', () => {
  it('sem retorno do autorizador, falha e não baixa estoque', async () => {
    const { usecase, steps, entrada, estoque } = montar({ semRetorno: true })

    await expect(usecase.execute(entrada(), steps)).rejects.toThrow(
      /não retornou a nota da venda VENDA-2026-0001 em 15m/
    )

    // O estado que existe de verdade no varejo: venda gravada, sem documento
    // fiscal, mercadoria ainda na prateleira.
    expect(estoque.baixas).toEqual([])
    expect(steps.ids).not.toContain('registrar-nota-fiscal')
  })

  it('o relatório separa a causa dos itens que ficaram sem baixa', async () => {
    const { usecase, steps, entrada, callback } = montar({ semRetorno: true })

    await expect(usecase.execute(entrada(), steps)).rejects.toThrow()

    const { relatorio } = callback.chamadas[0]
    expect(relatorio.status).toBe('PARCIAL')
    expect(relatorio.falhas[0]).toMatchObject({
      tipo: 'NOTA_FISCAL',
      chave: 'VENDA-2026-0001',
      code: 'NOTA_FISCAL_NAO_RETORNOU',
    })
    // Código próprio: o cliente não deve concluir que o banco recusou o
    // movimento — ele nem chegou a ser tentado.
    expect(relatorio.falhas.slice(1)).toEqual([
      expect.objectContaining({
        tipo: 'ITEM',
        chave: 'SKU-001-PRETO-M',
        numeroItem: 1,
        code: 'NOTA_FISCAL_NAO_EMITIDA',
      }),
      expect.objectContaining({
        tipo: 'ITEM',
        chave: 'SKU-002-UNICO',
        numeroItem: 2,
        code: 'NOTA_FISCAL_NAO_EMITIDA',
      }),
    ])
  })
})

describe('IntegrarVendaUseCase — sinal correlacionado à venda errada', () => {
  it('recusa nota cujo Venda_Id não é o desta run', async () => {
    // O `match` do motor casa o campo do topo do evento; a nota carrega o dela
    // aninhado. Num sinal publicado à mão os dois podem discordar — e como a
    // persistência grava por `nota.vendaId`, o documento acabaria em outra venda.
    const { usecase, steps, entrada, vendas, estoque } = montar({
      nota: comNota({ Venda_Id: 'VENDA-2026-9999' }),
    })

    await expect(usecase.execute(entrada(), steps)).rejects.toThrow(
      /correlacionado à venda VENDA-2026-0001 traz Venda_Id VENDA-2026-9999/
    )

    expect(vendas.notas).toEqual([])
    expect(estoque.baixas).toEqual([])
  })
})

describe('IntegrarVendaUseCase — nota rejeitada', () => {
  it('registra a rejeição, não baixa estoque e termina sem lançar', async () => {
    const { usecase, steps, entrada, estoque, vendas } = montar({
      nota: NOTA_REJEITADA,
    })

    const resultado = await usecase.execute(entrada(), steps)

    // Rejeição é dado de negócio: a run termina verde, com o relatório no
    // callback. Pintar de vermelho toda venda que a SEFAZ recusa treinaria o
    // plantão a ignorar a UI.
    expect(vendas.notas[0].status).toBe('REJEITADA')
    expect(estoque.baixas).toEqual([])
    expect(resultado.notaFiscal).toContain('REJEITADA')
    expect(resultado.integrados).toBe(1)
  })

  it('o callback traz o cStat e o motivo da SEFAZ', async () => {
    const { usecase, steps, entrada, callback } = montar({ nota: NOTA_REJEITADA })

    await usecase.execute(entrada(), steps)

    expect(callback.chamadas[0].relatorio.falhas[0]).toMatchObject({
      tipo: 'NOTA_FISCAL',
      code: 'NOTA_FISCAL_REJEITADA',
      mensagem: expect.stringContaining('(539)'),
    })
  })
})

describe('IntegrarVendaUseCase — falhas de passo', () => {
  it('item sem estoque não impede a baixa dos outros', async () => {
    // ADR-007 herdado: um SKU sem cadastro não pode bloquear os outros nove
    // itens do mesmo cupom.
    const { usecase, steps, entrada, estoque, callback } = montar({
      falhasDeEstoque: {
        'SKU-001-PRETO-M': new SkuSemEstoqueError('SKU-001-PRETO-M'),
      },
    })

    const resultado = await usecase.execute(entrada(), steps)

    expect(estoque.baixas.map(b => b.sku)).toEqual(['SKU-002-UNICO'])
    expect(resultado.integrados).toBe(3)
    expect(callback.chamadas[0].relatorio.falhas).toEqual([
      expect.objectContaining({
        tipo: 'ITEM',
        chave: 'SKU-001-PRETO-M',
        numeroItem: 1,
        code: 'SKU_SEM_ESTOQUE',
      }),
    ])
  })

  it('saldo insuficiente entra no relatório com o número que faltou', async () => {
    const { usecase, steps, entrada, callback } = montar({
      falhasDeEstoque: {
        'SKU-002-UNICO': new EstoqueInsuficienteError('SKU-002-UNICO', 1, 0),
      },
    })

    await usecase.execute(entrada(), steps)

    expect(callback.chamadas[0].relatorio.falhas[0]).toMatchObject({
      code: 'ESTOQUE_INSUFICIENTE',
      mensagem: 'Estoque insuficiente para SKU-002-UNICO: solicitado 1, disponível 0',
    })
  })

  it('falha ao persistir aborta o fluxo — sem venda não se emite nota', async () => {
    const { usecase, steps, entrada, emissor } = montar({
      erroDoBanco: new BancoIndisponivelError('conexão recusada'),
    })

    await expect(usecase.execute(entrada(), steps)).rejects.toBeInstanceOf(
      BancoIndisponivelError
    )

    // Uma NFe no mundo sem venda correspondente aqui é o pior estado possível.
    expect(emissor.solicitacoes).toEqual([])
  })

  it('falha ao solicitar a emissão aborta antes de esperar por nada', async () => {
    const { usecase, steps, entrada } = montar({
      erroDoEmissor: new Error('502 emissor fora do ar'),
    })

    await expect(usecase.execute(entrada(), steps)).rejects.toThrow(
      /emissor fora do ar/
    )

    expect(steps.ids).not.toContain('aguardar-nota-fiscal')
  })
})
