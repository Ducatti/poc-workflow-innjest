# Contrato — Invariantes de domínio

Fonte da verdade em código: `src/domain/entities/{artigo,sku,preco}.ts`.

Duas camadas de validação, com papéis distintos:

| Camada | Onde | O que checa | Falha resulta em |
|---|---|---|---|
| **Schema** | TypeBox, borda HTTP | forma: campo presente, tipo certo | `400` sincrônico (RF-02) |
| **Invariante** | factory de domínio, passo `validar-payload` | regra de negócio: NCM com 8 dígitos, imagem com ordem ≥ 1 | erro não-retentável + callback (RF-08) |

A duplicação é intencional. O schema dá feedback imediato a quem chama a API; a
invariante protege o workflow de eventos publicados por outro caminho (`inngest.send`
direto, replay de evento antigo, produtor futuro) e é o único ponto que o core
nunca vê violado.

Toda invariante roda **antes** da primeira chamada ao core. Não existe cenário de
"metade do lote integrada, metade rejeitada na validação".

---

## `createArtigo(input: CreateArtigoInput): Artigo`

A factory é validador **e** mapper: recebe o shape do fio (`PascalCase`, como o
cliente envia) e devolve a entidade em `camelCase`. Um único lugar sabe traduzir,
e ele é puro e testável.

Lança `ArtigoInvalidoError` (`code: ARTIGO_INVALIDO`).

| # | Invariante | Mensagem |
|---|---|---|
| INV-A01 | `Artigo_Sku` não vazio após trim | `Artigo_Sku é obrigatório` |
| INV-A02 | `Artigo_Sku` com no máximo 60 chars | `Artigo_Sku deve ter no máximo 60 caracteres` |
| INV-A03 | `Descricao` não vazia após trim | `Descricao é obrigatória` |
| INV-A04 | `Ncm` casa `/^\d{8}$/` | `Ncm deve ter 8 dígitos numéricos` |
| INV-A05 | `OrigemMercadoria` inteiro entre 0 e 8 | `OrigemMercadoria deve ser um inteiro entre 0 e 8` |
| INV-A06 | `Skus` com pelo menos 1 item | `Artigo deve ter pelo menos um SKU` |
| INV-A07 | `Sku` único dentro do artigo | `SKU duplicado no artigo: <sku>` |
| INV-A08 | `Peso`, `Altura`, `Largura`, `Comprimento`, `Custo`, quando presentes, finitos e ≥ 0 | `<campo> deve ser um número não negativo` |
| INV-A09 | `AvaliacaoNota`, quando presente, entre 0 e 5 | `AvaliacaoNota deve estar entre 0 e 5` |
| INV-A10 | `Desativacao`, quando string, é data ISO válida | `Desativacao deve ser uma data ISO válida` |

INV-A07 não é preciosismo: SKU duplicado geraria dois passos com o mesmo id, e o
Inngest memoizaria o segundo silenciosamente. Melhor rejeitar do que integrar
menos itens do que o cliente acha que enviou (ver
[events.md](events.md#identificadores-de-passo)).

INV-A02 vem do limite de tamanho do id de passo, não de regra do core.

### Entidade resultante

```ts
interface Artigo {
  readonly artigoSku: string
  readonly descricao: string
  readonly ncm: string
  readonly origemMercadoria: number
  readonly tags: readonly Tag[]
  readonly skus: readonly Sku[]
  readonly opcionais: Readonly<ArtigoOpcionais>  // demais campos, já limpos
}
```

`opcionais` agrupa os campos que a aplicação não interpreta e só repassa ao core.
Fica separado para deixar explícito o que é regra de negócio nossa e o que é
carga em trânsito — e para o mapper de saída não precisar enumerar 15 campos.

---

## `createSku(input: CreateSkuInput, artigoSku: string): Sku`

Recebe `artigoSku` do pai porque o SKU aninhado não carrega a referência e o core
exige (premissa P-02).

Lança `SkuInvalidoError` (`code: SKU_INVALIDO`).

| # | Invariante | Mensagem |
|---|---|---|
| INV-S01 | `Sku` não vazio após trim | `Sku é obrigatório` |
| INV-S02 | `Sku` com no máximo 60 chars | `Sku deve ter no máximo 60 caracteres` |
| INV-S03 | `CodigoEAN`/`CodigoEANTributavel`, quando não vazios, com 8, 12, 13 ou 14 dígitos | `<campo> deve ter 8, 12, 13 ou 14 dígitos` |
| INV-S04 | `CorHexadecimal`/`CorHexadecimalSecundaria`, quando não vazios, casam `/^#[0-9a-fA-F]{6}$/` | `<campo> deve ser um hexadecimal no formato #RRGGBB` |
| INV-S05 | `Imagens[].Ordem` inteiro ≥ 1 | `Imagens[].Ordem deve ser um inteiro maior ou igual a 1` |
| INV-S06 | `Imagens[].url` absoluta `http`/`https` | `Imagens[].url deve ser uma URL http(s) absoluta` |
| INV-S07 | `Imagens[].Ordem` sem repetição | `Ordem de imagem duplicada: <ordem>` |
| INV-S08 | `Inclusao`/`Desativacao`, quando string, datas ISO válidas | `<campo> deve ser uma data ISO válida` |

String vazia (`""`) em campo opcional é tratada como **ausente**, não como valor
inválido — o payload do prompt usa `""` em `CorSecundaria`,
`CorHexadecimalSecundaria` e `Vitrine4_Descricao` com esse sentido. Por isso
INV-S03 e INV-S04 dizem "quando não vazios".

`Inclusao: "2026-07-20T00:00:00"` (sem timezone) é aceito: `Date.parse` resolve
como hora local. Não normalizamos para UTC — o valor vai ao core como veio, e
reinterpretar fuso do cliente é inventar informação.

---

## `createPreco(input: CreatePrecoInput): Preco`

Lança `PrecoInvalidoError` (`code: PRECO_INVALIDO`).

| # | Invariante | Mensagem |
|---|---|---|
| INV-P01 | `PoliticaPreco_Codigo` inteiro > 0 | `PoliticaPreco_Codigo deve ser um inteiro maior que zero` |
| INV-P02 | `Artigo_Sku` não vazio após trim | `Artigo_Sku é obrigatório` |
| INV-P03 | `Vigencia` data ISO válida | `Vigencia deve ser uma data ISO válida` |
| INV-P04 | `PrecoVista` finito > 0 | `PrecoVista deve ser maior que zero` |
| INV-P05 | `PrecoPrazo`, quando presente, finito > 0 | `PrecoPrazo deve ser maior que zero` |
| INV-P06 | `PrecoAnterior`, quando presente, finito > 0 | `PrecoAnterior deve ser maior que zero` |

Deliberadamente **não** validado: `PrecoPrazo >= PrecoVista`. É plausível, mas
não está no prompt e não há exemplo que confirme — inventar essa regra rejeitaria
promoção legítima. Fica registrado aqui como pergunta ao negócio, não como código.

`Sku: null` é válido e significa preço no nível do artigo.

---

## Validação em lote

O passo `validar-payload` **não** para no primeiro erro: valida todos os itens e
acumula as falhas. Motivo prático — um lote de 500 artigos com 30 problemas de
cadastro exige 30 ciclos de correção se o relatório vier um por vez.

```
para cada artigo:
  tenta createArtigo -> acumula ArtigoInvalidoError
  para cada sku: tenta createSku -> acumula SkuInvalidoError
se acumulou alguma falha:
  lança PayloadInvalidoError(falhas)   // code: PAYLOAD_INVALIDO, não-retentável
```

`PayloadInvalidoError` carrega a lista de falhas; o handler do workflow a converte
no relatório de callback e em `NonRetriableError`.
