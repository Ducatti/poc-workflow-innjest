# Contrato — Invariantes de domínio (venda)

Fonte da verdade em código: `src/domain/entities/{venda,nota-fiscal}.ts`.

Mesma divisão de papéis da [spec 001](../../001-integracao-produtos-precos/contracts/domain-invariants.md):
o schema TypeBox valida **forma** e devolve `400` na hora; a factory de domínio
valida **regra de negócio** e roda dentro do workflow.

Uma diferença que importa: aqui a validação **não acumula falhas**. Um lote de
500 artigos com 30 problemas merece um relatório com os 30; uma venda é
indivisível, e a primeira invariante violada já recusa o cupom inteiro.

---

## `createVenda(input: CreateVendaInput): Venda`

Lança `VendaInvalidaError` (`code: VENDA_INVALIDA`), com `chave = Venda_Id` — ou
`#sem-id` quando é justamente o `Venda_Id` que falta.

| # | Invariante | Mensagem |
|---|---|---|
| INV-V01 | `Venda_Id` não vazio após trim | `Venda_Id é obrigatório` |
| INV-V02 | `Venda_Id` com no máximo 60 chars | `Venda_Id deve ter no máximo 60 caracteres` |
| INV-V03 | `Loja_Id` não vazio | `Loja_Id é obrigatório` |
| INV-V04 | `Pdv_Id` não vazio | `Pdv_Id é obrigatório` |
| INV-V05 | `EmitidaEm` é data ISO válida | `EmitidaEm deve ser uma data ISO válida` |
| INV-V06 | `Itens` com pelo menos 1 | `Venda deve ter pelo menos um item` |
| INV-V07 | `Itens[].NumeroItem` inteiro ≥ 1 | `Itens[].NumeroItem deve ser um inteiro maior ou igual a 1` |
| INV-V08 | `Itens[].NumeroItem` único na venda | `NumeroItem duplicado na venda: <n>` |
| INV-V09 | `Itens[].Sku` não vazio, ≤ 60 chars | `Itens[n].Sku é obrigatório` |
| INV-V10 | `Itens[].Artigo_Sku` não vazio | `Itens[n].Artigo_Sku é obrigatório` |
| INV-V11 | `Itens[].Descricao` não vazia | `Itens[n].Descricao é obrigatório` |
| INV-V12 | `Itens[].Quantidade` finita > 0 | `Itens[n].Quantidade deve ser maior que zero` |
| INV-V13 | `Itens[].ValorUnitario` finito > 0 | `Itens[n].ValorUnitario deve ser maior que zero` |
| INV-V14 | `Itens[].ValorDesconto` ≥ 0 e ≤ bruto do item | `Itens[n].ValorDesconto não pode ser maior que o valor bruto do item` |
| INV-V15 | `Pagamentos` com pelo menos 1 | `Venda deve ter pelo menos uma forma de pagamento` |
| INV-V16 | `Pagamentos[].Forma` na lista fechada | `Pagamentos[i].Forma deve ser uma de: DINHEIRO, CHEQUE, CREDITO, DEBITO, VALE, PIX, OUTRO` |
| INV-V17 | `Pagamentos[].Valor` finito > 0 | `Pagamentos[i].Valor deve ser maior que zero` |
| INV-V18 | `Pagamentos[].Parcelas`, quando presente, inteiro ≥ 1 | `Pagamentos[i].Parcelas deve ser um inteiro maior ou igual a 1` |
| INV-V19 | Soma dos pagamentos = total da venda, ± R$ 0,01 | `Soma dos pagamentos (X) diverge do total da venda (Y)` |

O rótulo do item na mensagem usa o **`NumeroItem`**, não a posição no array:
`Itens[7].Sku é obrigatório` localiza a linha do cupom que o operador tem na mão.

### INV-V08, e por que não é preciosismo

`NumeroItem` duplicado geraria dois passos com o mesmo id
(`estoque:1:SKU-A`), e o motor memoizaria o segundo em silêncio — baixando
**menos** estoque do que a venda consumiu. Mesmo raciocínio do
[INV-A07](../../001-integracao-produtos-precos/contracts/domain-invariants.md).

O mesmo **SKU** em duas linhas, ao contrário, é legítimo e aceito: o que precisa
ser único é o item.

### INV-V19, e a tolerância

`Math.abs(169.80 - 169.79)` dá `0.010000000000019327` em ponto flutuante — maior
que um centavo. Por isso a comparação arredonda a diferença
(`domain/validation/dinheiro.ts`), e por isso os totais são somados item a item
com arredondamento do acumulado. Sem isso, três itens de R$ 0,10 rejeitariam um
pagamento de R$ 0,30.

### Totais derivados

`valorBruto`, `valorDesconto` e `valorTotal` **não** são recebidos: são
calculados a partir de `Quantidade`, `ValorUnitario` e `ValorDesconto` de cada
item. Ver [ADR-011](../plan.md#adr-011--totais-derivados-dos-itens-conferidos-contra-os-pagamentos).

```
item.valorTotal  = arredondar(quantidade × valorUnitario) − valorDesconto
venda.valorBruto = Σ arredondar(quantidade × valorUnitario)
venda.valorTotal = Σ item.valorTotal
```

### Entidade resultante

```ts
interface Venda {
  readonly vendaId: string
  readonly lojaId: string
  readonly pdvId: string
  readonly emitidaEm: string
  readonly itens: readonly ItemVenda[]
  readonly pagamentos: readonly PagamentoVenda[]
  readonly valorBruto: number
  readonly valorDesconto: number
  readonly valorTotal: number
  readonly opcionais: Readonly<VendaOpcionais>   // cliente, observacao
}
```

`Cliente` só com campos vazios vira **ausente**, não objeto vazio: consumidor não
identificado é o caso normal na NFC-e, e um grupo `dest` vazio no documento
fiscal é diferente de nenhum grupo `dest`.

---

## `createNotaFiscal(input: CreateNotaFiscalInput): NotaFiscal`

Lança `NotaFiscalInvalidaError` (`code: NOTA_FISCAL_INVALIDA`).

| # | Invariante | Mensagem |
|---|---|---|
| INV-N01 | `Venda_Id` não vazio | `Venda_Id é obrigatório` |
| INV-N02 | `Status` ∈ {`AUTORIZADA`, `REJEITADA`} | `Status deve ser um de: AUTORIZADA, REJEITADA` |
| INV-N03 | `AUTORIZADA` exige `ChaveAcesso` | `ChaveAcesso é obrigatória quando a nota está AUTORIZADA` |
| INV-N04 | `AUTORIZADA` exige `Protocolo` | `Protocolo é obrigatório quando a nota está AUTORIZADA` |
| INV-N05 | `REJEITADA` exige `Motivo` | `Motivo é obrigatório quando a nota está REJEITADA` |
| INV-N06 | `ChaveAcesso`, quando presente, casa `/^\d{44}$/` | `ChaveAcesso deve ter 44 dígitos numéricos` |
| INV-N07 | `Modelo`, quando presente, é 55 ou 65 | `Modelo deve ser um de: 55, 65` |
| INV-N08 | `Serie`/`Numero`, quando presentes, inteiros ≥ 0 | `<campo> deve ser um inteiro não negativo` |
| INV-N09 | `AutorizadaEm`, quando presente, data ISO válida | `AutorizadaEm deve ser uma data ISO válida` |

`Status` é normalizado para maiúscula antes da checagem.

### Por que estas invariantes existem

Este dado chega de fora **duas vezes**: pelo webhook do autorizador e, depois,
pelo evento que reacorda o workflow. Um retorno "autorizado" sem chave de acesso
passaria pelo schema HTTP, viraria `chave_acesso = NULL` na tabela — e a baixa de
estoque teria acontecido em cima de um documento que não existe.

O XML (`Xml`) é **carga opaca**: trafega, é persistido e nunca é interpretado.
Interpretar cada campo do layout da NFe seria reimplementar a SEFAZ.

### Correlação cruzada (RF-51)

Além das invariantes acima, o use case confere que `nota.vendaId` é o da run:

```
se nota.vendaId !== venda.vendaId → NotaFiscalInvalidaError
```

O `match` do motor casa `data.vendaId`, que é o campo do **topo** do evento; a
nota carrega o dela aninhado. Num sinal publicado à mão os dois podem discordar —
e como a persistência grava por `nota.vendaId`, o documento acabaria numa venda
que não é aquela.

---

## Códigos de falha acrescentados

Todos entram em `CODIGOS_FALHA` (`domain/errors/domain.errors.ts`) — sem isso,
o codec que atravessa a serialização do passo os reporta como
`ERRO_DESCONHECIDO`.

| Código | Quando | Retenta? | HTTP |
|---|---|---|---|
| `VENDA_INVALIDA` | invariante de venda violada | não | 400 |
| `NOTA_FISCAL_INVALIDA` | retorno fiscal fora do contrato | não | 400 |
| `NOTA_FISCAL_REJEITADA` | SEFAZ recusou o documento | não | — |
| `NOTA_FISCAL_NAO_RETORNOU` | prazo de espera esgotou | não | — |
| `NOTA_FISCAL_NAO_EMITIDA` | item sem baixa por falta de documento autorizado | — (não é lançado) | — |
| `EMISSOR_INDISPONIVEL` | 5xx/429/408, timeout, conexão recusada | **sim** | 502 |
| `EMISSOR_REJEITOU_EMISSAO` | 4xx do emissor | não | 502 |
| `ESTOQUE_INSUFICIENTE` | saldo menor que o vendido | não | 409 |
| `SKU_SEM_ESTOQUE` | SKU fora do controle de estoque | não | 409 |
| `BANCO_INDISPONIVEL` | conexão, pool, sintaxe — tudo que não é classe 23 | **sim** | 503 |
| `BANCO_CONFLITO` | violação de integridade (SQLSTATE classe 23) | não | 409 |

`NOTA_FISCAL_NAO_EMITIDA` não é erro lançado: é o simétrico do
`ARTIGO_PAI_FALHOU` da spec 001. Existe para o cliente não concluir que o banco
recusou o movimento — ele nem chegou a ser tentado.
