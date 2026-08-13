# Spec 001 — Integração de Produtos e Tabelas de Preço via Inngest

| | |
|---|---|
| **Status** | ✅ Implementado e aceito — 2026-08-07 |
| **Fase** | POC |
| **Fonte** | [prompts/planejamento-inicial.md](../../prompts/planejamento-inicial.md) |
| **Verificação** | 459 testes, cobertura ~99% linhas; CA-01 a CA-15 conferidos ([demo.md](demo.md)) |

Este documento descreve **o que** o sistema faz e **por quê**. O **como** está em
[plan.md](plan.md); as etapas, em [tasks.md](tasks.md); os contratos exatos, em
[contracts/](contracts/).

---

## 1. Objetivo

Demonstrar o Inngest como gerenciador de workflows de integração, sobre a base
Fastify + Clean Architecture já existente, através de duas integrações reais:
artigos/SKUs e tabelas de preço.

A POC é considerada bem-sucedida se responder, com código rodando, a três
perguntas:

1. **Durabilidade** — quando o 3º SKU de um lote falha, o replay reintegra só
   aquele SKU, não o lote inteiro?
2. **Retry inteligente** — erro de payload não gasta tentativa; core fora do ar
   gasta e recupera sozinho?
3. **Observabilidade** — dá para ver, na UI, cada artigo e cada SKU como um passo
   com entrada, saída e número de tentativas?

Se a resposta a qualquer uma delas for "não", a POC falhou mesmo que a integração
funcione.

## 2. Atores

| Ator | Papel |
|---|---|
| **Cliente** | Sistema externo. Envia o payload e recebe callback em caso de erro. |
| **Core** | API externa de destino (`/api/IntegracaoProduto/*`). |
| **Inngest** | Motor de workflow. Persiste estado da run, reexecuta passos, faz retry. |
| **Esta aplicação** | Recebe, valida, orquestra os passos e notifica falhas. |

## 3. Casos de uso

### UC-01 — Integração de Artigos/SKUs

O cliente envia, numa única mensagem, uma lista de artigos com seus SKUs
aninhados. Para cada artigo, o sistema integra primeiro o artigo
(`/api/IntegracaoProduto/Artigo`) e só depois seus SKUs
(`/api/IntegracaoProduto/SKU`). Falhas são reportadas ao cliente por callback.

### UC-02 — Integração de Tabelas de Preço

O cliente envia uma lista de registros de preço. Cada registro é integrado em
`/api/IntegracaoProduto/Preco`. Falhas são reportadas ao cliente por callback.

## 4. Requisitos funcionais

Notação: `QUANDO <gatilho>, O SISTEMA DEVE <comportamento>`.

### 4.1 Ingestão

- **RF-01** — QUANDO o cliente faz `POST /integracoes/produtos` com um envelope
  válido, O SISTEMA DEVE responder **202 Accepted** com `requestId` e `eventId`,
  sem ter chamado o core.
- **RF-02** — QUANDO o envelope não bate com o schema (campo obrigatório ausente,
  tipo errado, `payload` vazio), O SISTEMA DEVE responder **400** com a mensagem
  de validação e **não** publicar evento.
- **RF-03** — QUANDO o cliente não informa `requestId`, O SISTEMA DEVE gerar um
  UUID e devolvê-lo na resposta.
- **RF-04** — QUANDO dois `POST` chegam com o mesmo `requestId` dentro de 24h,
  O SISTEMA DEVE executar o workflow **uma única vez**.
- **RF-05** — O SISTEMA DEVE expor `POST /integracoes/precos` com as mesmas
  garantias RF-01 a RF-04.
- **RF-06** — Os dois endpoints DEVEM aparecer no OpenAPI em `/docs`, com exemplos
  iguais aos payloads de [contracts/http-api.md](contracts/http-api.md).

### 4.2 Validação de domínio

- **RF-07** — QUANDO o workflow inicia, O SISTEMA DEVE validar as invariantes de
  domínio de **todos** os itens antes de qualquer chamada ao core.
- **RF-08** — QUANDO qualquer item viola uma invariante, O SISTEMA DEVE abortar o
  workflow **sem chamar o core**, marcar o erro como não-retentável e disparar o
  callback com a lista completa de itens inválidos.
- **RF-09** — As invariantes obrigatórias são as de
  [contracts/domain-invariants.md](contracts/domain-invariants.md). Campo não
  listado como obrigatório é opcional e trafega sem alteração.

### 4.3 Orquestração (UC-01)

- **RF-10** — Para cada artigo, O SISTEMA DEVE chamar `/Artigo` **antes** de
  qualquer SKU daquele artigo.
- **RF-11** — QUANDO a integração de um artigo falha, O SISTEMA DEVE **não**
  integrar nenhum SKU daquele artigo, registrar a falha e **seguir** para o
  próximo artigo.
- **RF-12** — QUANDO a integração de um SKU falha, O SISTEMA DEVE registrar a
  falha e seguir para o próximo SKU e para o próximo artigo.
- **RF-13** — Cada artigo e cada SKU DEVEM ser um passo independente do workflow,
  com identificador estável derivado da chave de negócio (`artigo:<Artigo_Sku>`,
  `sku:<Artigo_Sku>:<Sku>`).
- **RF-14** — QUANDO um passo já concluído é reexecutado num replay, O SISTEMA
  DEVE reaproveitar o resultado memoizado e **não** repetir a chamada HTTP.

### 4.4 Orquestração (UC-02)

- **RF-15** — Cada registro de preço DEVE ser um passo independente, com id
  `preco:<PoliticaPreco_Codigo>:<Artigo_Sku>:<Sku|_>`.
- **RF-16** — QUANDO um registro de preço falha, O SISTEMA DEVE registrar a falha
  e seguir para o próximo.

### 4.5 Retry

- **RF-17** — QUANDO o core responde 5xx, 429 ou a conexão falha (timeout, DNS,
  socket), O SISTEMA DEVE tratar como **retentável**.
- **RF-18** — QUANDO o core responde 4xx (exceto 429), O SISTEMA DEVE tratar como
  **não-retentável** — o payload não vai melhorar sozinho.
- **RF-19** — QUANDO o core responde 429 com `Retry-After`, O SISTEMA DEVE
  respeitar o intervalo informado antes da próxima tentativa.
- **RF-20** — Cada passo DEVE ter no máximo 3 retentativas (4 tentativas totais).

### 4.6 Callback

- **RF-21** — QUANDO o workflow termina com uma ou mais falhas, O SISTEMA DEVE
  fazer `POST` no `callbackUrl` do envelope com o relatório de
  [contracts/callback.md](contracts/callback.md).
- **RF-22** — QUANDO o workflow termina sem falhas, O SISTEMA DEVE **não** chamar
  o callback.
- **RF-23** — O callback DEVE ser um passo do workflow, sujeito a retry, e DEVE
  ocorrer **uma única vez** por run mesmo com replays.
- **RF-24** — QUANDO o callback falha após todas as tentativas, O SISTEMA DEVE
  falhar a run (visível na UI) e registrar log de erro — nunca engolir a falha.

### 4.7 Infraestrutura

- **RF-25** — ~~`docker compose up` DEVE subir, com um comando e sem passo
  manual: app, Inngest, Postgres, core-mock e callback-mock, com o app já
  sincronizado no Inngest.~~
  **Revogado pela [spec 003](../003-motor-duravel/spec.md) em 2026-08-13
  (RF-66).** O motor durável exige chaves, e chave com default é segredo
  commitado. Hoje o `up` pede um `cp .env.example .env` antes. O resto do
  requisito — subir tudo e sincronizar sozinho — continua valendo.
- **RF-26** — O core-mock DEVE permitir provocar falha determinística por chave,
  para demonstrar retry e callback sem depender do core real. O callback-mock DEVE
  registrar os relatórios recebidos e permitir forçar 5xx e 4xx, para demonstrar a
  exaustão de retentativas do callback.
- **RF-27** — O `CORE_BASE_URL` DEVE ser trocável por env para apontar ao core
  real sem alteração de código.
- **RF-28** — O Postgres DEVE subir provisionado e com conectividade verificada
  pelo app, mesmo que nenhum dos dois workflows desta fase escreva nele.
- **RF-29** — `GET /health` DEVE continuar respondendo 200 sem depender de
  Inngest, core ou banco. A prontidão de dependências vai em `GET /health/ready`.

## 5. Requisitos não funcionais

- **RNF-01** — A regra de dependência atual continua valendo e verificada no
  lint. `inngest` entra na lista de frameworks proibidos em `domain/` e
  `application/`.
- **RNF-02** — Nenhum `container.resolve()` fora de `main/`.
- **RNF-03** — Todo use case testável sem Inngest, sem Fastify e sem rede.
- **RNF-04** — Os thresholds de cobertura do `vitest.config.ts` (90/90/85/90)
  continuam passando. Sem baixar threshold para acomodar código novo.
- **RNF-05** — `npm run check` verde.
- **RNF-06** — Chamadas ao core e ao callback com timeout explícito. Sem
  requisição pendurada por padrão do runtime.
- **RNF-07** — Nenhum segredo (`CORE_API_KEY`, chaves do Inngest) em log ou em
  corpo de callback.

## 6. Critérios de aceite

Todos conferidos em 2026-08-07. Roteiro reproduzível dos manuais em
[demo.md](demo.md).

| # | Cenário | Resultado esperado | Como foi verificado | |
|---|---|---|---|---|
| CA-01 | `POST /integracoes/produtos` com o payload do prompt | 202; passos `validar-payload`, `artigo:SKU-001`, `sku:SKU-001:*`, `artigo:SKU-002`, `sku:SKU-002:*`; core recebeu 2 `/Artigo` e 3 `/SKU` na ordem; sem callback | integração + engine + demo | ✅ |
| CA-02 | Payload sem `Artigo_Sku` | 400 na ingestão, nenhum evento publicado | integração + demo | ✅ |
| CA-03 | `Ncm` com 3 dígitos, passando pelo schema HTTP | falha no passo `validar-payload`, **zero** chamadas ao core, callback com o item inválido | engine + demo | ✅ |
| CA-04 | SKU com chave `FAIL-*` (core devolve 500) | passo do SKU tenta **4×**; artigo e SKUs irmãos **1×** cada; laço segue; 1 callback `PARCIAL` | demo | ✅ |
| CA-05 | Artigo com chave `FAIL-*` | `/SKU` daquele artigo **nunca** chamado; próximo artigo integrado; callback com `CORE_INDISPONIVEL` + `ARTIGO_PAI_FALHOU` | unitário + demo | ✅ |
| CA-06 | Core devolve 422 para um SKU | **1** tentativa; `CORE_REJEITOU_INTEGRACAO`; demais itens seguem | unitário + demo | ✅ |
| CA-07 | Core devolve 429 com `Retry-After: 5` | intervalo entre tentativas ≈ 5,0s, não o backoff padrão | unitário + demo | ✅ |
| CA-08 | Dois POSTs com o mesmo `requestId` | ambos 202; **uma** run; core recebe 1 `/Artigo` + 1 `/SKU`, não 2+2 | demo | ✅ |
| CA-09 | Run com falhas | exatamente 1 POST no `callbackUrl`, corpo conforme contrato | unitário + engine + demo | ✅ |
| CA-10 | Run sem falhas | zero POST no `callbackUrl` | unitário + engine | ✅ |
| CA-11 | `callbackUrl` que devolve 500 | 4 tentativas do callback; run vermelha; log de erro do `onFailure` com `runId` e `requestId` | demo | ✅ |
| CA-12 | Payload de preço do prompt | 202; passo `preco:1:SKU-001:_`; 1 POST em `/Preco` com `"Sku": null` | integração + engine + demo | ✅ |
| CA-13 | `docker compose up -d --build` em máquina limpa | 4 serviços saudáveis; `apps synced` no log do Inngest; painel em `localhost:8288` | demo | ✅ |
| CA-14 | `/health/ready` com o probe do banco falhando | 503, e `/health` continua 200 | integração | ✅ |
| CA-15 | `npm run check` | verde; cobertura 98,7% stmts / 94,8% branches, acima dos thresholds | CI | ✅ |

### Objetivo, respondido com evidência

| Pergunta | Evidência |
|---|---|
| **Durabilidade** | Em CA-04 o Inngest reinvocou a função 4 vezes (retentativas do SKU) e `Artigo SKU-010` foi chamado **1×**. Os passos concluídos voltaram memoizados em vez de bater no core. |
| **Retry inteligente** | CA-04 (5xx → 4 tentativas), CA-06 (422 → 1 tentativa), CA-07 (429 → respeita `Retry-After`), CA-03 (payload inválido → zero chamada ao core). |
| **Observabilidade** | CA-01: um passo por artigo e por SKU, com id legível (`sku:SKU-001:SKU-001-PRETO-M`), entrada, saída e contador de tentativas próprios no painel. |

## 7. Fora de escopo

Explicitamente **não** entra nesta fase — para não confundir "não implementado"
com "esquecido":

- Persistência de runs, auditoria ou histórico próprio em Postgres. O banco sobe
  provisionado para os próximos workflows (decisão do usuário); o estado das runs
  desta fase é o do Inngest.
- Autenticação/autorização nos endpoints de ingestão.
- Callback de sucesso. O prompt pede callback só em caso de erro.
- Reprocesso manual por endpoint. O replay é o da UI do Inngest.
- Multi-tenant, rate limit por cliente, versionamento de contrato.
- Substituir o domínio `Product` do template. Ele fica como referência viva do
  padrão e é o que sustenta parte da cobertura atual.
- ~~Inngest em modo self-hosted durável (`inngest start` + `INNGEST_POSTGRES_URI`).
  O compose usa `inngest dev`; a variante durável fica documentada e comentada.~~
  **Entrou em escopo na [spec 003](../003-motor-duravel/spec.md)**, quando a spec
  002 trouxe runs que ficam suspensas por minutos e o motor efêmero deixou de ser
  aceitável.

## 8. Premissas

Assunções tomadas por falta de informação. Cada uma é um ponto de falha se
estiver errada — todas estão isoladas num único arquivo, para custar pouco
corrigir.

| # | Premissa | Onde vive | Risco se errada |
|---|---|---|---|
| **P-01** | `/Artigo` aceita **um** artigo por requisição, sem o array `Skus` | `core.gateway.ts` + mapper | Alto — trocar mapper e granularidade do passo |
| **P-02** | `/SKU` aceita **um** SKU por requisição, com `Artigo_Sku` referenciando o pai | mapper | Alto |
| **P-03** | `/Preco` aceita **um** registro por requisição | mapper | Médio |
| **P-04** | Autenticação no core é header `X-API-Key` | `core.gateway.ts` | Baixo — um header |
| **P-05** | Core responde 2xx para sucesso e 4xx/5xx com corpo `{ message }` ou texto | `core.gateway.ts` | Baixo |
| **P-06** | Campos ausentes no "Produto Mínimo" do prompt são de fato opcionais | invariantes de domínio | Médio |
| **P-07** | `OrigemMercadoria` é o código fiscal brasileiro, inteiro de 0 a 8 | `createArtigo` | Baixo |
| **P-08** | `Ncm` tem 8 dígitos numéricos | `createArtigo` | Baixo |
| **P-09** | Callback aceita `POST` JSON sem autenticação | `client-callback.gateway.ts` | Médio |

**P-01 a P-03 precisam de confirmação antes do go-live.** Para a POC, o core-mock
implementa exatamente essas premissas, então elas ficam verificadas contra o mock
e não contra a realidade.

## 9. Glossário

| Termo | Significado |
|---|---|
| **Artigo** | Produto "pai". Agrupa SKUs. Chave: `Artigo_Sku`. |
| **SKU** | Variante vendável (cor/tamanho). Chave: `Sku`. |
| **Run** | Uma execução de workflow no Inngest. |
| **Passo (step)** | Unidade retentável e memoizada dentro de uma run. |
| **Envelope** | Wrapper do payload com `callbackUrl` e `requestId`. |
| **Memoização** | Passo já concluído devolve o resultado gravado, sem reexecutar. |
| **Não-retentável** | Erro que não melhora com nova tentativa; encerra o passo na hora. |
