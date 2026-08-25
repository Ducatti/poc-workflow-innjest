import { Type, type Static } from '@sinclair/typebox'

/**
 * Contrato HTTP do workflow de venda. Mesmas regras da
 * [ingestão de produtos](integracao.schemas.ts):
 *
 * - schema e tipo definidos uma vez só, via TypeBox + `Static<>`;
 * - **sem `Type.Ref`** nos itens do payload — o type provider do Fastify
 *   reexporta typebox v1 e resolve referência como `unknown`, o que apagaria a
 *   checagem de contrato justamente na entrada;
 * - aqui se valida **forma**; as regras de negócio (total × pagamentos, item
 *   duplicado, chave de acesso com 44 dígitos) moram nas factories de domínio.
 *
 * Dois contratos moram neste arquivo porque são as duas pontas da mesma
 * conversa: o PDV manda a venda, o autorizador devolve a nota.
 */

const StringOuNulo = Type.Union([Type.String(), Type.Null()])

// ─── Payload de venda ────────────────────────────────────────────────────────

export const ItemVendaPayloadSchema = Type.Object({
  NumeroItem: Type.Integer({
    minimum: 1,
    examples: [1],
    description:
      'Sequencial do item no cupom. Único dentro da venda: é o que dá ' +
      'identidade ao passo de baixa de estoque e o que impede baixa dupla.',
  }),
  Sku: Type.String({ examples: ['SKU-001-PRETO-M'] }),
  Artigo_Sku: Type.String({ examples: ['SKU-001'] }),
  Descricao: Type.String({ examples: ['Camiseta Básica Algodão Preto M'] }),
  Quantidade: Type.Number({ exclusiveMinimum: 0, examples: [2] }),
  ValorUnitario: Type.Number({ exclusiveMinimum: 0, examples: [79.9] }),
  ValorDesconto: Type.Optional(Type.Number({ minimum: 0, examples: [9.9] })),
  Ncm: Type.Optional(Type.String({ examples: ['61091000'] })),
  Cfop: Type.Optional(Type.String({ examples: ['5102'] })),
  UnidadeComercial: Type.Optional(Type.String({ examples: ['UN'] })),
  CodigoEAN: Type.Optional(Type.String({ examples: ['7891234567890'] })),
})

export const PagamentoVendaPayloadSchema = Type.Object({
  Forma: Type.String({
    examples: ['CREDITO'],
    description:
      'DINHEIRO, CHEQUE, CREDITO, DEBITO, VALE, PIX ou OUTRO. Lista fechada ' +
      'porque cada uma vira um tPag do layout da NFe.',
  }),
  Valor: Type.Number({ exclusiveMinimum: 0, examples: [100] }),
  Parcelas: Type.Optional(Type.Integer({ minimum: 1, examples: [2] })),
  Autorizacao: Type.Optional(Type.String({ examples: ['883421'] })),
  Bandeira: Type.Optional(Type.String({ examples: ['VISA'] })),
})

export const ClienteVendaPayloadSchema = Type.Object({
  Documento: Type.Optional(Type.String({ examples: ['34475634008'] })),
  Nome: Type.Optional(Type.String({ examples: ['Consumidor'] })),
})

export const VendaPayloadSchema = Type.Object({
  Venda_Id: Type.String({
    minLength: 1,
    maxLength: 60,
    examples: ['VENDA-2026-0001'],
    description:
      'Chave de negócio da venda. Serve de id de passo, de chave de ' +
      'idempotência (default do requestId) e de correlação com o retorno fiscal.',
  }),
  Loja_Id: Type.String({ examples: ['LOJA-SP-01'] }),
  Pdv_Id: Type.String({ examples: ['PDV-03'] }),
  EmitidaEm: Type.String({ examples: ['2026-08-12T14:32:10'] }),
  Itens: Type.Array(ItemVendaPayloadSchema, { minItems: 1 }),
  Pagamentos: Type.Array(PagamentoVendaPayloadSchema, { minItems: 1 }),
  Cliente: Type.Optional(ClienteVendaPayloadSchema),
  Observacao: Type.Optional(Type.String()),
})

// ─── Envelope ────────────────────────────────────────────────────────────────

const RequestId = Type.Optional(
  Type.String({
    minLength: 1,
    maxLength: 128,
    description:
      'Chave de idempotência da run. AO CONTRÁRIO dos outros endpoints, se ' +
      'omitido o default é o próprio Venda_Id — reenviar o mesmo cupom por ' +
      'retry de rede NÃO emite dois documentos fiscais nem baixa o estoque em ' +
      'dobro. Informe um valor explícito só para reprocessar de propósito.',
  })
)

const CallbackUrl = Type.String({
  format: 'uri',
  description: 'URL absoluta http(s) chamada em caso de falha na venda.',
})

/**
 * Exemplo de corpo inteiro, pelo mesmo motivo da ingestão de produtos: sem ele o
 * Swagger UI preenche opcional com `"string"` e monta uma requisição que passa
 * no schema e morre nas invariantes.
 *
 * Os números fecham de propósito, e é a conta que a INV-V16 confere:
 * item 1 = 2 × 79,90 − 9,90 = 149,90; item 2 = 19,90; total = 169,80 =
 * 100,00 no crédito + 69,80 em dinheiro.
 */
const EXEMPLO_VENDA = {
  callbackUrl: 'http://callback-mock:8081/callback',
  payload: {
    Venda_Id: 'VENDA-2026-0001',
    Loja_Id: 'LOJA-SP-01',
    Pdv_Id: 'PDV-03',
    EmitidaEm: '2026-08-12T14:32:10',
    Cliente: { Documento: '34475634008', Nome: 'Consumidor' },
    Itens: [
      {
        NumeroItem: 1,
        Sku: 'SKU-001-PRETO-M',
        Artigo_Sku: 'SKU-001',
        Descricao: 'Camiseta Básica Algodão Preto M',
        Quantidade: 2,
        ValorUnitario: 79.9,
        ValorDesconto: 9.9,
        Ncm: '61091000',
        Cfop: '5102',
        UnidadeComercial: 'UN',
        CodigoEAN: '7891234567890',
      },
      {
        NumeroItem: 2,
        Sku: 'SKU-002-UNICO',
        Artigo_Sku: 'SKU-002',
        Descricao: 'Produto Mínimo',
        Quantidade: 1,
        ValorUnitario: 19.9,
      },
    ],
    Pagamentos: [
      {
        Forma: 'CREDITO',
        Valor: 100,
        Parcelas: 2,
        Bandeira: 'VISA',
        Autorizacao: '883421',
      },
      { Forma: 'DINHEIRO', Valor: 69.8 },
    ],
  },
}

const EXEMPLO_RETORNO_FISCAL = {
  Venda_Id: 'VENDA-2026-0001',
  Status: 'AUTORIZADA',
  ChaveAcesso: '35260607870440001110650300000000021000001943',
  Protocolo: '135260000123456',
  Modelo: 65,
  Serie: 30,
  Numero: 2,
  AutorizadaEm: '2026-08-12T14:32:18-03:00',
  CodigoStatus: '100',
}

export const VendaBodySchema = Type.Object(
  {
    requestId: RequestId,
    callbackUrl: CallbackUrl,
    payload: VendaPayloadSchema,
  },
  { $id: 'VendaBody', examples: [EXEMPLO_VENDA] }
)

/**
 * O que o autorizador devolve. O schema é frouxo de propósito nos campos
 * condicionais — "chave obrigatória quando AUTORIZADA" é regra de negócio, não
 * de forma, e mora em `createNotaFiscal`. Duplicá-la aqui como `anyOf` daria
 * uma mensagem de erro ilegível para quem integra.
 */
export const RetornoFiscalBodySchema = Type.Object(
  {
    Venda_Id: Type.String({ minLength: 1, examples: ['VENDA-2026-0001'] }),
    Status: Type.String({
      examples: ['AUTORIZADA'],
      description: 'AUTORIZADA ou REJEITADA.',
    }),
    ChaveAcesso: Type.Optional(
      Type.Union([Type.String(), Type.Null()], {
        examples: ['35260607870440001110650300000000021000001943'],
        description: '44 dígitos. Obrigatória quando AUTORIZADA.',
      })
    ),
    Protocolo: Type.Optional(
      Type.Union([Type.String(), Type.Null()], {
        examples: ['135260000123456'],
        description: 'Protocolo de autorização. Obrigatório quando AUTORIZADA.',
      })
    ),
    Motivo: Type.Optional(
      Type.Union([Type.String(), Type.Null()], {
        description: 'Obrigatório quando REJEITADA.',
      })
    ),
    Modelo: Type.Optional(Type.Integer({ examples: [65] })),
    Serie: Type.Optional(Type.Integer({ examples: [30] })),
    Numero: Type.Optional(Type.Integer({ examples: [2] })),
    AutorizadaEm: Type.Optional(StringOuNulo),
    CodigoStatus: Type.Optional(Type.String({ examples: ['100'] })),
    QrCode: Type.Optional(Type.String()),
    UrlConsulta: Type.Optional(Type.String()),
    Xml: Type.Optional(
      Type.String({
        description: 'XML autorizado, repassado e persistido sem interpretação.',
      })
    ),
  },
  { $id: 'RetornoFiscalBody', examples: [EXEMPLO_RETORNO_FISCAL] }
)

// ─── Respostas ───────────────────────────────────────────────────────────────

export const VendaAceitaSchema = Type.Object(
  {
    data: Type.Object({
      requestId: Type.String(),
      eventId: Type.String(),
      vendaId: Type.String(),
      itens: Type.Integer({ description: 'Itens recebidos no cupom.' }),
    }),
  },
  { $id: 'VendaAceita' }
)

export const RetornoFiscalAceitoSchema = Type.Object(
  {
    data: Type.Object({
      vendaId: Type.String(),
      status: Type.String(),
      eventId: Type.String(),
    }),
  },
  { $id: 'RetornoFiscalAceito' }
)

export type ItemVendaPayloadDto = Static<typeof ItemVendaPayloadSchema>
export type PagamentoVendaPayloadDto = Static<typeof PagamentoVendaPayloadSchema>
export type VendaPayloadDto = Static<typeof VendaPayloadSchema>
export type VendaBody = Static<typeof VendaBodySchema>
export type RetornoFiscalBody = Static<typeof RetornoFiscalBodySchema>
export type VendaAceita = Static<typeof VendaAceitaSchema>
export type RetornoFiscalAceito = Static<typeof RetornoFiscalAceitoSchema>

/** Registrados uma vez no server para virarem components/schemas no OpenAPI. */
export const vendaSharedSchemas = [
  VendaBodySchema,
  RetornoFiscalBodySchema,
  VendaAceitaSchema,
  RetornoFiscalAceitoSchema,
]
