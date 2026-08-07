import { Type, type Static } from '@sinclair/typebox'

/**
 * Contrato HTTP de ingestão. Schema e tipo definidos uma vez só — o type provider
 * do Fastify usa estes mesmos schemas para tipar o handler.
 *
 * A garantia importante: `ArtigoPayloadDto` é estruturalmente compatível com
 * `CreateArtigoInput` do domínio. Se um dos dois divergir, o
 * [controller](../controllers/integracao.controller.ts) deixa de compilar — o
 * schema não pode aceitar payload que a factory de domínio não saiba ler.
 *
 * Papéis: aqui se valida **forma** (campo presente, tipo certo) e o cliente recebe
 * 400 na hora; as regras de negócio ficam nas factories de domínio, executadas no
 * primeiro passo do workflow. Ver contracts/domain-invariants.md.
 *
 * ## Por que sem `Type.Ref` nos itens do payload
 *
 * `@fastify/type-provider-typebox@6` reexporta `typebox` (v1) enquanto este repo
 * usa `@sinclair/typebox` (0.34) — dois sistemas de tipo distintos. Eles casam
 * estruturalmente para schema comum, mas **não** para `TRef`: o `Static` do
 * provider resolve uma referência como `unknown`.
 *
 * Na direção da resposta isso passa silencioso (`unknown` aceita qualquer coisa —
 * é o `{ data: unknown }` que aparece no exemplo do README). Na direção do body
 * seria pior: `req.body.payload` viraria `unknown[]` e o contrato deixaria de ser
 * verificado justamente na entrada, que é onde vem dado de terceiro.
 *
 * Por isso os schemas de item são inlinados aqui, e não registrados como
 * components. Custa um OpenAPI menos normalizado; paga com checagem de contrato
 * real em compilação.
 */

// ─── Payload de produto ──────────────────────────────────────────────────────

export const TagSchema = Type.Object({
  Descricao: Type.String({ examples: ['Cor'] }),
  Valor: Type.String({ examples: ['Preto'] }),
})

export const ImagemSkuSchema = Type.Object({
  Ordem: Type.Integer({ examples: [1] }),
  url: Type.String({
    examples: ['https://cdn.exemplo.com/sku-001-preto-m/1.jpg'],
  }),
})

/**
 * `null` explícito é valor válido, **distinto** de campo ausente: o payload do
 * prompt manda `Desativacao: null`, e `Sku: null` numa tabela de preço significa
 * "vale para todos os SKUs do artigo".
 *
 * Preservar essa distinção exige `coerceTypes: false` no ajv — com a coerção
 * ligada (default do Fastify), o `anyOf` tenta o primeiro ramo e converte `null`
 * em `''`, apagando o significado antes de o handler ver o dado. A opção é
 * definida em [server.ts](../server.ts).
 */
const StringOuNulo = Type.Union([Type.String(), Type.Null()])

const DataOuNulo = Type.Optional(StringOuNulo)

export const SkuPayloadSchema = Type.Object({
  Sku: Type.String({ examples: ['SKU-001-PRETO-M'] }),
  Imagens: Type.Array(ImagemSkuSchema),
  Sku_Pai: Type.Optional(Type.String()),
  CodigoEcommerce: Type.Optional(Type.String()),
  Cor: Type.Optional(Type.String()),
  CorSecundaria: Type.Optional(Type.String()),
  Tamanho: Type.Optional(Type.String()),
  DescricaoFiscal: Type.Optional(Type.String()),
  CodigoEAN: Type.Optional(Type.String()),
  CodigoEANTributavel: Type.Optional(Type.String()),
  CorHexadecimal: Type.Optional(Type.String()),
  CorHexadecimalSecundaria: Type.Optional(Type.String()),
  Inclusao: DataOuNulo,
  Desativacao: DataOuNulo,
})

export const ArtigoPayloadSchema = Type.Object({
  Artigo_Sku: Type.String({ examples: ['SKU-001'] }),
  Descricao: Type.String({ examples: ['Camiseta Básica Algodão'] }),
  Ncm: Type.String({ examples: ['61091000'] }),
  OrigemMercadoria: Type.Integer({ examples: [0] }),
  Tags: Type.Array(TagSchema),
  Skus: Type.Array(SkuPayloadSchema, { minItems: 1 }),
  DescricaoSite: Type.Optional(Type.String()),
  DescritivoSite: Type.Optional(Type.String()),
  Unidade: Type.Optional(Type.String()),
  Vitrine1_Descricao: Type.Optional(Type.String()),
  Vitrine2_Descricao: Type.Optional(Type.String()),
  Vitrine3_Descricao: Type.Optional(Type.String()),
  Vitrine4_Descricao: Type.Optional(Type.String()),
  Marca: Type.Optional(Type.String()),
  Html: Type.Optional(Type.String()),
  Peso: Type.Optional(Type.Number()),
  Altura: Type.Optional(Type.Number()),
  Largura: Type.Optional(Type.Number()),
  Comprimento: Type.Optional(Type.Number()),
  Custo: Type.Optional(Type.Number()),
  AvaliacaoNota: Type.Optional(Type.Number()),
  AvaliacaoQuantidade: Type.Optional(Type.Integer()),
  Desativacao: DataOuNulo,
})

// ─── Payload de preço ────────────────────────────────────────────────────────

export const PrecoPayloadSchema = Type.Object({
  PoliticaPreco_Codigo: Type.Integer({ examples: [1] }),
  Artigo_Sku: Type.String({ examples: ['SKU-001'] }),
  Vigencia: Type.String({ examples: ['2026-08-01T00:00:00'] }),
  PrecoVista: Type.Number({ examples: [79.9] }),
  PoliticaPreco_Nome: Type.Optional(Type.String()),
  /** `null` significa preço no nível do artigo, valendo para todos os SKUs. */
  Sku: Type.Optional(StringOuNulo),
  PrecoPrazo: Type.Optional(Type.Number()),
  PrecoAnterior: Type.Optional(Type.Number()),
  Condicao: Type.Optional(Type.String()),
})

// ─── Envelope ────────────────────────────────────────────────────────────────

const RequestId = Type.Optional(
  Type.String({
    minLength: 1,
    maxLength: 128,
    description:
      'Chave de idempotência: reenviar o MESMO valor dentro de 24h devolve 202 mas ' +
      'NÃO reprocessa o lote — use isso para tornar seguro o retry de um POST que ' +
      'deu timeout. Se omitido, um UUID v4 é gerado e devolvido, e cada envio é ' +
      'uma integração nova.',
  })
)

const CallbackUrl = Type.String({
  format: 'uri',
  description: 'URL absoluta http(s) chamada em caso de falha na integração.',
})

/**
 * Exemplos de **corpo inteiro**, e não só por campo.
 *
 * O Swagger UI monta o body de "Try it out" a partir do schema: campo opcional sem
 * exemplo vira `"string"`. Isso produzia uma requisição que passa no schema e
 * quebra nas invariantes de domínio — `CodigoEAN: "string"`,
 * `CorHexadecimal: "string"`, `Inclusao: "string"` — e a primeira experiência de
 * quem abre `/docs` era uma run vermelha.
 *
 * O `callbackUrl` aponta para o cliente falso do compose, alcançável pelo DNS
 * interno. Fora do compose, troque pela URL do seu cliente.
 *
 * **Sem `requestId` de propósito.** Ele é chave de idempotência de 24h: um valor
 * fixo no exemplo faria o "Try it out" rodar na primeira vez e, da segunda em
 * diante, devolver 202 sem disparar nada — o painel mostra o evento com
 * "Functions triggered: —" e parece que o trigger quebrou. Omitido, cada clique
 * gera um UUID novo e uma integração nova.
 */
const EXEMPLO_CALLBACK_URL = 'http://callback-mock:8081/callback'

const EXEMPLO_PRODUTOS = {
  callbackUrl: EXEMPLO_CALLBACK_URL,
  payload: [
    {
      Artigo_Sku: 'SKU-001',
      Descricao: 'Camiseta Básica Algodão',
      DescricaoSite: 'Camiseta Básica',
      DescritivoSite: 'Camiseta 100% algodão, gola redonda',
      Ncm: '61091000',
      Unidade: 'UN',
      OrigemMercadoria: 0,
      Vitrine1_Descricao: 'Vestuário',
      Vitrine2_Descricao: 'Camisetas',
      Vitrine3_Descricao: 'Masculino',
      Marca: 'WizosWear',
      Peso: 0.25,
      Altura: 2,
      Largura: 20,
      Comprimento: 30,
      Html: '<p>Descrição rica do produto</p>',
      AvaliacaoNota: 4.5,
      AvaliacaoQuantidade: 120,
      Desativacao: null,
      Custo: 19.9,
      Tags: [
        { Descricao: 'Cor', Valor: 'Preto' },
        { Descricao: 'Tamanho', Valor: 'M' },
      ],
      Skus: [
        {
          Sku: 'SKU-001-PRETO-M',
          Sku_Pai: 'SKU-001-PRETO',
          CodigoEcommerce: 'ECOM-001-PRETO-M',
          Cor: 'Preto',
          Tamanho: 'M',
          DescricaoFiscal: 'Camiseta Básica Algodão Preto M',
          CodigoEAN: '7891234567890',
          CodigoEANTributavel: '7891234567890',
          CorHexadecimal: '#000000',
          Inclusao: '2026-07-20T00:00:00',
          Desativacao: null,
          Imagens: [
            { Ordem: 1, url: 'https://cdn.exemplo.com/sku-001-preto-m/1.jpg' },
            { Ordem: 2, url: 'https://cdn.exemplo.com/sku-001-preto-m/2.jpg' },
          ],
        },
      ],
    },
    {
      Artigo_Sku: 'SKU-002',
      Descricao: 'Produto Mínimo',
      Ncm: '39269090',
      OrigemMercadoria: 0,
      Tags: [],
      Skus: [{ Sku: 'SKU-002-UNICO', Imagens: [] }],
    },
  ],
}

const EXEMPLO_PRECOS = {
  callbackUrl: EXEMPLO_CALLBACK_URL,
  payload: [
    {
      PoliticaPreco_Codigo: 1,
      PoliticaPreco_Nome: 'Tabela Varejo',
      Artigo_Sku: 'SKU-001',
      Sku: null,
      Vigencia: '2026-08-01T00:00:00',
      PrecoVista: 79.9,
      PrecoPrazo: 89.9,
      PrecoAnterior: 99.9,
      Condicao: 'Novo',
    },
  ],
}

export const IntegracaoProdutosBodySchema = Type.Object(
  {
    requestId: RequestId,
    callbackUrl: CallbackUrl,
    payload: Type.Array(ArtigoPayloadSchema, { minItems: 1 }),
  },
  { $id: 'IntegracaoProdutosBody', examples: [EXEMPLO_PRODUTOS] }
)

export const IntegracaoPrecosBodySchema = Type.Object(
  {
    requestId: RequestId,
    callbackUrl: CallbackUrl,
    payload: Type.Array(PrecoPayloadSchema, { minItems: 1 }),
  },
  { $id: 'IntegracaoPrecosBody', examples: [EXEMPLO_PRECOS] }
)

// ─── Respostas ───────────────────────────────────────────────────────────────

export const IntegracaoProdutosAceitaSchema = Type.Object(
  {
    data: Type.Object({
      requestId: Type.String(),
      eventId: Type.String(),
      artigos: Type.Integer({ description: 'Artigos recebidos no lote.' }),
      skus: Type.Integer({ description: 'SKUs recebidos no lote.' }),
    }),
  },
  { $id: 'IntegracaoProdutosAceita' }
)

export const IntegracaoPrecosAceitaSchema = Type.Object(
  {
    data: Type.Object({
      requestId: Type.String(),
      eventId: Type.String(),
      precos: Type.Integer(),
    }),
  },
  { $id: 'IntegracaoPrecosAceita' }
)

export const ProntidaoResponseSchema = Type.Object(
  {
    status: Type.Union([Type.Literal('ok'), Type.Literal('degraded')]),
    checks: Type.Record(
      Type.String(),
      Type.Union([Type.Literal('up'), Type.Literal('down')])
    ),
  },
  { $id: 'ProntidaoResponse' }
)

export type TagDto = Static<typeof TagSchema>
export type ImagemSkuDto = Static<typeof ImagemSkuSchema>
export type SkuPayloadDto = Static<typeof SkuPayloadSchema>
export type ArtigoPayloadDto = Static<typeof ArtigoPayloadSchema>
export type PrecoPayloadDto = Static<typeof PrecoPayloadSchema>
export type IntegracaoProdutosBody = Static<typeof IntegracaoProdutosBodySchema>
export type IntegracaoPrecosBody = Static<typeof IntegracaoPrecosBodySchema>
export type IntegracaoProdutosAceita = Static<
  typeof IntegracaoProdutosAceitaSchema
>
export type IntegracaoPrecosAceita = Static<typeof IntegracaoPrecosAceitaSchema>
export type ProntidaoResponse = Static<typeof ProntidaoResponseSchema>

/**
 * Registrados uma vez no server para virarem components/schemas no OpenAPI.
 * Só os que têm `$id` — os schemas de item são inlinados (ver nota no topo).
 */
export const integracaoSharedSchemas = [
  IntegracaoProdutosBodySchema,
  IntegracaoPrecosBodySchema,
  IntegracaoProdutosAceitaSchema,
  IntegracaoPrecosAceitaSchema,
  ProntidaoResponseSchema,
]
