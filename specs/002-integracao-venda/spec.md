# Spec 002 — Integração de Venda com emissão fiscal assíncrona

| | |
|---|---|
| **Status** | ✅ Implementado e aceito — 2026-08-13 |
| **Fase** | POC |
| **Fonte** | [prompts/criacao-workflow-venda.md](../../prompts/criacao-workflow-venda.md) |
| **Depende de** | [Spec 001](../001-integracao-produtos-precos/spec.md) — reaproveita `StepRunner`, callback e a política de erro |
| **Verificação** | 709 testes, cobertura ~98% linhas / ~94% branches; CA-16 a CA-30 conferidos ([demo.md](demo.md)) |

Este documento descreve **o que** o sistema faz e **por quê**. O **como** está em
[plan.md](plan.md); as etapas, em [tasks.md](tasks.md); os contratos exatos, em
[contracts/](contracts/).

---

## 1. Objetivo

A spec 001 provou durabilidade, retry e observabilidade num workflow que só
**empurra** dados. Este workflow acrescenta a peça que faltava e que é a mais
difícil de fazer à mão: **esperar**.

Uma venda de PDV depende de um terceiro que responde quando quer — o autorizador
fiscal. Entre o pedido de emissão e a autorização passam segundos ou minutos, e
nesse intervalo o processo não pode ficar segurando conexão, nem pode perder o
estado se o container reiniciar.

A POC é bem-sucedida se responder, com código rodando, a três perguntas novas:

1. **Espera durável** — a run fica suspensa esperando o retorno fiscal, sobrevive
   a um `docker compose restart app` e retoma do ponto exato?
2. **Correlação** — o retorno da venda A acorda a run da venda A, e não a de B,
   com dezenas de runs suspensas ao mesmo tempo?
3. **Contingência** — quando o retorno **não** chega, a run termina reportando
   uma venda sem documento fiscal em vez de ficar pendurada para sempre? E o
   estoque continua intacto?

Se a resposta a qualquer uma for "não", a POC falhou mesmo que a venda seja
gravada.

## 2. Atores

| Ator | Papel |
|---|---|
| **PDV** | Sistema de frente de caixa. Envia a venda e recebe callback em caso de erro. |
| **Autorizador fiscal** | Serviço externo de emissão. Aceita a solicitação e devolve o veredito **depois**, por webhook. |
| **Postgres** | Onde a venda, o documento fiscal e o estoque de fato vivem. |
| **Inngest** | Motor de workflow. Persiste o estado da run, **suspende** na espera, reexecuta passos e faz retry. |
| **Esta aplicação** | Recebe, valida, orquestra e notifica falhas. |

## 3. Casos de uso

### UC-03 — Integração de venda

O PDV envia um cupom com itens, quantidades, valores e formas de pagamento. O
sistema persiste a venda, solicita o documento fiscal, **aguarda** a autorização
e, uma vez autorizada, baixa o estoque item a item. Falhas são reportadas ao PDV
por callback.

### UC-04 — Retorno do autorizador fiscal

O autorizador chama um webhook com o veredito (autorizada ou rejeitada). O
sistema valida, publica o sinal correlacionado e responde na hora — a run
suspensa é acordada pelo motor.

## 4. Requisitos funcionais

Notação: `QUANDO <gatilho>, O SISTEMA DEVE <comportamento>`.

### 4.1 Ingestão (UC-03)

- **RF-30** — QUANDO o PDV faz `POST /integracoes/vendas` com um envelope
  válido, O SISTEMA DEVE responder **202 Accepted** com `requestId`, `eventId`,
  `vendaId` e a contagem de itens, sem ter persistido nem emitido nada.
- **RF-31** — QUANDO o envelope não bate com o schema, O SISTEMA DEVE responder
  **400** e **não** publicar evento.
- **RF-32** — QUANDO o PDV não informa `requestId`, O SISTEMA DEVE usar o
  `Venda_Id` como chave de idempotência. Diferente da ingestão de produtos
  (RF-03), **não** se gera UUID: o mesmo cupom reenviado por retry de rede não
  pode emitir dois documentos fiscais nem baixar estoque em dobro.
- **RF-33** — QUANDO dois `POST` chegam com o mesmo `requestId` dentro de 24h,
  O SISTEMA DEVE executar o workflow **uma única vez**.

### 4.2 Validação de domínio

- **RF-34** — QUANDO o workflow inicia, O SISTEMA DEVE validar as invariantes de
  [contracts/domain-invariants.md](contracts/domain-invariants.md) antes de
  qualquer escrita ou chamada externa.
- **RF-35** — QUANDO a venda viola qualquer invariante, O SISTEMA DEVE abortar
  **sem persistir e sem emitir**, marcar o erro como não-retentável e disparar o
  callback. Diferente do lote de produtos, **não** há acumulação de falhas: uma
  venda é indivisível.
- **RF-36** — O SISTEMA DEVE **derivar** os totais a partir de quantidade, preço
  e desconto de cada item, e recusar a venda quando a soma dos pagamentos
  divergir do total em mais de R$ 0,01.

### 4.3 Orquestração (UC-03)

- **RF-37** — O SISTEMA DEVE persistir a venda **antes** de solicitar o
  documento fiscal. Uma NFe autorizada sem venda correspondente no banco é o
  pior estado possível deste fluxo.
- **RF-38** — A solicitação de emissão DEVE ser assíncrona: o passo termina
  quando o emissor **aceita**, não quando a SEFAZ autoriza.
- **RF-39** — O SISTEMA DEVE **suspender** a run até o retorno fiscal chegar,
  sem processo ocupado e sobrevivendo a restart do container.
- **RF-40** — A espera DEVE ser correlacionada pelo `Venda_Id`: o retorno de uma
  venda acorda apenas a run daquela venda.
- **RF-41** — QUANDO o prazo de espera esgota, O SISTEMA DEVE encerrar a run com
  `NOTA_FISCAL_NAO_RETORNOU`, **não** baixar estoque e reportar por callback.
- **RF-42** — O SISTEMA DEVE baixar o estoque **somente** de venda com documento
  fiscal autorizado. Baixar estoque de venda recusada some com mercadoria que
  continua na prateleira.
- **RF-43** — QUANDO o documento é rejeitado, O SISTEMA DEVE registrar a
  rejeição com motivo e `cStat`, **não** baixar estoque, reportar por callback e
  **terminar a run sem erro** — rejeição da SEFAZ é dado de negócio, não falha de
  sistema.
- **RF-44** — Cada item DEVE ser um passo independente, com id derivado de chave
  de negócio (`estoque:<NumeroItem>:<Sku>`).
- **RF-45** — QUANDO a baixa de um item falha, O SISTEMA DEVE registrar a falha e
  **seguir** para o próximo item.

### 4.4 Estoque

- **RF-46** — A baixa DEVE ser **idempotente por item de venda**: reexecutar o
  passo não pode subtrair duas vezes.
- **RF-47** — A baixa DEVE ser atômica sob concorrência: duas vendas do mesmo SKU
  não podem ambas vender a última peça.
- **RF-48** — QUANDO o SKU não está cadastrado no controle de estoque, O SISTEMA
  DEVE reportar `SKU_SEM_ESTOQUE`; QUANDO o saldo é insuficiente,
  `ESTOQUE_INSUFICIENTE`. São causas com ações corretivas distintas e não podem
  ser confundidas no relatório.

### 4.5 Retorno fiscal (UC-04)

- **RF-49** — O SISTEMA DEVE expor `POST /integracoes/vendas/nota-fiscal`,
  respondendo **202** e publicando o sinal.
- **RF-50** — QUANDO o retorno viola as invariantes de nota fiscal (autorizada
  sem chave de acesso, rejeitada sem motivo, chave fora de 44 dígitos), O SISTEMA
  DEVE responder **400** e **não** publicar o sinal.
- **RF-51** — QUANDO o `Venda_Id` do retorno diverge do da run correlacionada, O
  SISTEMA DEVE recusar o retorno em vez de gravar o documento na venda errada.

### 4.6 Retry

- **RF-52** — Indisponibilidade do banco (`BANCO_INDISPONIVEL`) e do emissor
  (`EMISSOR_INDISPONIVEL`) DEVEM ser **retentáveis**.
- **RF-53** — `VENDA_INVALIDA`, `NOTA_FISCAL_INVALIDA`, `NOTA_FISCAL_REJEITADA`,
  `NOTA_FISCAL_NAO_RETORNOU`, `EMISSOR_REJEITOU_EMISSAO`, `ESTOQUE_INSUFICIENTE`
  e `SKU_SEM_ESTOQUE` DEVEM ser **não-retentáveis**.
- **RF-53a** — Violação de integridade no banco (SQLSTATE classe 23) DEVE ser
  **não-retentável** (`BANCO_CONFLITO`) e distinta de indisponibilidade: é
  determinística, e reportá-la como "banco fora do ar" manda o plantão
  investigar um banco saudável.

### 4.7 Persistência

- **RF-54** — O SISTEMA DEVE gravar venda, itens, pagamentos, documento fiscal e
  movimentos de estoque no Postgres, com o schema de
  [contracts/persistencia.md](contracts/persistencia.md).
- **RF-55** — O schema DEVE ser aplicado no boot, de forma idempotente,
  funcionando tanto em volume novo quanto em volume já existente.
- **RF-56** — `salvar` e `registrarNotaFiscal` DEVEM ser idempotentes por
  `venda_id`.

### 4.8 Infraestrutura

- **RF-57** — `docker compose up` DEVE subir também o `fiscal-mock`, que aceita a
  solicitação (202) e devolve o veredito **depois**, por webhook.
- **RF-58** — O `fiscal-mock` DEVE permitir provocar, por prefixo de `Venda_Id`,
  os quatro cenários: emissor fora do ar, emissor recusando, SEFAZ rejeitando e
  retorno que nunca chega.
- **RF-59** — `FISCAL_BASE_URL` DEVE ser trocável por env para apontar ao emissor
  real sem alteração de código.

## 5. Requisitos não funcionais

- **RNF-08** — A regra de dependência continua valendo. A capacidade de
  **esperar** entra como método do port `StepRunner` (`waitFor`), não como import
  de `inngest` em `application/`.
- **RNF-09** — `IntegrarVendaUseCase` testável sem Inngest, sem Postgres e sem
  rede — inclusive os caminhos de rejeição e de prazo esgotado.
- **RNF-10** — Os thresholds de cobertura (90/90/85/90) continuam passando.
- **RNF-11** — `npm run check` verde.
- **RNF-12** — Chamadas ao emissor com timeout explícito.
- **RNF-13** — Nenhum segredo (`FISCAL_API_KEY`) em log ou em corpo de callback.
- **RNF-14** — SQL sempre parametrizado. Nenhuma interpolação de valor em string.

## 6. Critérios de aceite

Todos conferidos em 2026-08-13. Roteiro reproduzível dos manuais em [demo.md](demo.md).

| # | Cenário | Resultado esperado | Como foi verificado | |
|---|---|---|---|---|
| CA-16 | `POST /integracoes/vendas` com o cupom de exemplo | 202; `requestId` = `Venda_Id` | integração + demo | ✅ |
| CA-17 | Cupom cujos pagamentos não fecham com os itens | falha em `validar-venda`, **zero** escrita e **zero** chamada ao emissor, callback com `VENDA_INVALIDA` | unitário + engine | ✅ |
| CA-18 | `NumeroItem` duplicado no cupom | recusado na validação — não deixado para o motor memoizar em silêncio | unitário | ✅ |
| CA-19 | Cupom válido, até a suspensão | passos `validar-venda`, `persistir-venda`, `solicitar-nota-fiscal`; `aguardar-nota-fiscal` planejado como `WaitForEvent`; nenhum estoque baixado | engine + demo | ✅ |
| CA-20 | Espera registrada no motor | `event: venda/nota.retornada`, `match: data.vendaId`, `timeout` do env | engine + unitário | ✅ |
| CA-21 | Retorno autorizado chega | nota registrada; um passo `estoque:<n>:<sku>` por item; run verde sem callback | unitário + demo | ✅ |
| CA-22 | Retorno rejeitado chega | nota `REJEITADA` com `cStat` 539; **zero** baixa; callback `PARCIAL`; run **verde** | unitário + demo | ✅ |
| CA-23 | Retorno com `Venda_Id` de outra venda | recusado; nada gravado | unitário | ✅ |
| CA-24 | Ciclo completo com o `fiscal-mock` | venda 169,80 no banco; nota autorizada, chave de 44 dígitos; saldo 50→48 e 10→9; zero callback | demo | ✅ |
| CA-25 | `docker compose restart app` durante a espera | a run retomou do ponto exato; **uma** solicitação ao emissor e **dois** movimentos, apesar do restart | demo | ✅ |
| CA-26 | Três vendas suspensas, retornos fora de ordem (C, A, B) | cada venda recebeu a sua nota — A/1, B/2, C/3 | demo | ✅ |
| CA-27 | `Venda_Id` com prefixo `SUMIR-` | prazo de 45s esgotou; `NOTA_FISCAL_NAO_RETORNOU`; estoque **inalterado**; venda gravada sem nota; callback com os itens em `NOTA_FISCAL_NAO_EMITIDA` e `contratoOk: true` | unitário + demo | ✅ |
| CA-28 | `Venda_Id` com prefixo `FAIL-` | `solicitar-nota-fiscal` tentou **4×** ao longo de ~5 min; `EMISSOR_INDISPONIVEL` no `onFailure`; venda gravada **1×**. `REJECT-` tentou 1× | demo | ✅ |
| CA-29 | Item com SKU sem saldo | item 1 baixou, item 2 no relatório com `ESTOQUE_INSUFICIENTE` e o número que faltou; nota autorizada; run verde. SKU sem cadastro dá `SKU_SEM_ESTOQUE` | unitário + demo | ✅ |
| CA-30 | Mesmo cupom enviado 2× | dois 202, **uma** run: 1 nota, 2 movimentos, 1 emissão, saldo 38→36 | demo | ✅ |

### O que a demo pegou e a suíte não

Dois defeitos, ambos corrigidos e cobertos por teste:

1. **Violação de integridade era tratada como indisponibilidade.** O emissor falso
   reiniciou, reemitiu uma chave de acesso já usada, e o índice único recusou —
   mas `BancoIndisponivelError` é retentável, então o passo queimou quatro
   tentativas num `INSERT` que jamais passaria e ainda reportou "banco fora do ar"
   para um banco saudável. Hoje a classe 23 do SQLSTATE vira `BANCO_CONFLITO`,
   não-retentável. Ver [ADR-013](plan.md#adr-013--sql-puro-no-pg-schema-aplicado-no-boot).
2. **A numeração do `fiscal-mock` começava em 1**, então reiniciar o container
   reemitia chaves. Agora é semeada pelo relógio.

E um erro de roteiro: `FISCAL_MOCK_DELAY_MS=… docker compose up -d` não tinha
efeito, porque o compose fixava o valor. As duas variáveis que a demo ajusta
passaram a ser interpoladas (`${FISCAL_MOCK_DELAY_MS:-3000}`).

### Objetivo, respondido com evidência

| Pergunta | Onde a evidência aparece |
|---|---|
| **Espera durável** | CA-19 (a run para no `WaitForEvent`, sem consumir execução) + CA-25 (sobrevive a restart) |
| **Correlação** | CA-20 (o `match` é `data.vendaId`) + CA-23 (retorno cruzado é recusado) + CA-26 (retornos fora de ordem) |
| **Contingência** | CA-27 (prazo esgota e o estoque fica intacto) + CA-22 (rejeição da SEFAZ é dado, não erro) |

## 7. Fora de escopo

- **Cancelamento e carta de correção.** O fluxo é emissão; cancelar uma NFe é
  outro workflow, com outra janela legal.
- **Assinatura digital e transmissão real à SEFAZ.** O `fiscal-mock` gera XML com
  chave de acesso de DV válido, mas sem certificado e sem valor fiscal.
- **Cálculo de impostos.** ICMS, PIS, COFINS e IBS/CBS aparecem no exemplo de XML
  e **não** são calculados por nós — quem calcula é o emissor.
- **Reserva de estoque no momento da venda.** A baixa acontece depois da
  autorização (RF-42). Reserva otimista com compensação é decisão de outro ciclo.
- **Devolução e troca.** Nenhum movimento de estoque positivo.
- **Consulta de venda por API.** Os dados estão no Postgres; não há `GET`.
- **Autenticação nos endpoints.** Mantido fora de escopo, como na spec 001 —
  inclusive no webhook, o que é premissa **P-13**.

## 8. Premissas

| # | Premissa | Onde vive | Risco se errada |
|---|---|---|---|
| **P-10** | `/api/nfe/emitir` aceita **uma** venda por requisição e responde 202 com `{ Protocolo }` | `emissor-fiscal.gateway.ts` + mapper | Alto — trocar mapper e granularidade do passo |
| **P-11** | O emissor devolve o veredito por `POST` na `RetornoUrl` que recebe no corpo | mapper + `venda.routes.ts` | Alto — se o emissor só oferece polling, o desenho da espera muda |
| **P-12** | Autenticação no emissor é header `X-API-Key` | `emissor-fiscal.gateway.ts` | Baixo — um header |
| **P-13** | O webhook de retorno aceita `POST` JSON sem autenticação | `venda.routes.ts` | **Médio-alto** — em produção exige assinatura ou mTLS |
| **P-14** | `Venda_Id` é único e estável no PDV | idempotência da run e chave primária | Alto — id reaproveitado deduplicaria venda legítima |
| **P-15** | A lista de formas de pagamento cobre o varejo desta loja | `createVenda` + mapper fiscal | Médio — forma nova é uma linha, mas rejeita venda até ser adicionada |
| **P-16** | Totais devem ser derivados dos itens, não recebidos prontos | `createVenda` | Médio — se o PDV já manda o total autoritativo, a conferência muda de lado |
| **P-17** | O estoque é por SKU, sem controle por depósito ou lote | `estoque`, `estoque_movimento` | Médio — multi-depósito muda a chave das tabelas |

**P-10, P-11 e P-13 precisam de confirmação antes do go-live.** Para a POC, o
`fiscal-mock` implementa exatamente essas premissas — então elas ficam
verificadas contra o mock, não contra a realidade.

## 9. Glossário

Herda o da [spec 001](../001-integracao-produtos-precos/spec.md#9-glossário), mais:

| Termo | Significado |
|---|---|
| **Cupom / venda** | Uma transação de PDV. Chave: `Venda_Id`. |
| **Espera (`waitFor`)** | Passo que suspende a run até um sinal externo correlacionado, ou até o prazo. |
| **Sinal** | Evento que não dispara função: acorda uma run suspensa. |
| **Correlação** | Campo presente no evento de gatilho **e** no sinal, que liga um ao outro. |
| **Chave de acesso** | Identificador nacional da NFe/NFC-e: 44 dígitos com DV módulo 11. |
| **cStat** | Código de status da SEFAZ. `100` é autorizado. |
| **Contingência** | Venda concluída sem documento fiscal autorizado no prazo. |
| **Movimento de estoque** | Registro `(venda_id, numero_item)` que torna a baixa idempotente. |
