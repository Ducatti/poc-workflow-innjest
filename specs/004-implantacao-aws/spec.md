# Spec 004 — Implantação em produção na AWS (Kabum)

| | |
|---|---|
| **Status** | 🟡 Proposta — aguarda validação da infraestrutura Kabum |
| **Fase** | Produção, fase 1 (single-AZ) |
| **Escopo** | integração de **catálogo** (produtos/SKUs e preços) no sentido **Kabum → Wizos** |
| **Fora do escopo** | venda, pedido, nota fiscal, clientes; WizosCore; rede corporativa da Kabum; CI/CD |
| **Depende de** | [spec 003](../003-motor-duravel/spec.md) — o modo durável é o que esta implantação leva para produção |
| **Pré-requisito** | imagem de escopo reduzido — ver [§2](#2-pré-requisito-de-código-imagem-de-escopo-reduzido) |

Documento de **provisionamento**: a lista do que a equipe da Kabum precisa criar
na AWS, com versões, portas e justificativa. Não descreve regra de negócio — isso
está na spec [001](../001-integracao-produtos-precos/spec.md).

---

## 1. O que está sendo implantado

Uma integração **de mão única** nesta fase: o Kabum é o sistema master e a parte
ativa; ele chama o integrador para carregar catálogo no PDV.

| Sentido | Quem inicia | Dados | Endpoint |
|---|---|---|---|
| **Kabum → Wizos** | Kabum | artigos + SKUs | `POST /integracoes/produtos` |
| **Kabum → Wizos** | Kabum | tabelas de preço | `POST /integracoes/precos` |

O integrador é **assíncrono por contrato**: responde `202` com
`{ requestId, eventId }` e o trabalho acontece no motor de workflow, com passo
memoizado por chave de negócio, retry por passo e **um** callback de erro no
`callbackUrl` do envelope, com o relatório completo.

### Os dois processos

| Processo | Imagem | Papel |
|---|---|---|
| `workflow-api` | build deste repo (`node:22-alpine`) | recebe HTTP do Kabum, publica eventos **e executa os passos** do workflow (`/api/inngest`) |
| `inngest-engine` | `inngest/inngest:v1.43.0` | motor: fila, agendamento, memoização de passo, retry, histórico, painel |

> **O `workflow-api` é ao mesmo tempo entrada HTTP e executor.** O motor não roda
> código de negócio: ele chama `POST /api/inngest` no `workflow-api` a cada passo,
> assinando a requisição. Consequência para a rede: o tráfego motor→API é
> **obrigatório e interno**, e é o caminho mais quente da implantação.

## 2. Pré-requisito de código: imagem de escopo reduzido

**Este item é da Wizos, não da Kabum**, e bloqueia o deploy. A imagem atual
**não sobe sem banco**: `loadConfig()` exige `DATABASE_URL`, `FISCAL_BASE_URL`,
`FISCAL_API_KEY` e `FISCAL_RETORNO_URL`
([`src/main/config.ts`](../../src/main/config.ts)), `app.preparar()` aplica schema
e semeia estoque, e `/health/ready` responde 503 quando o Postgres não responde.

O que precisa mudar:

| # | Hoje | Necessário |
|---|---|---|
| 1 | `DATABASE_URL` e `FISCAL_*` na lista de obrigatórias | opcionais; ausência desliga o caminho de venda |
| 2 | `preparar()` aplica schema e semeia estoque | não executa sem banco configurado |
| 3 | `/health/ready` faz ping no Postgres — 503 sem ele | sem banco, readiness não tem o que checar |
| 4 | rotas e funções de venda sempre registradas | não registradas quando o caminho está desligado |

Duas formas de chegar lá:

- **Recomendado — wiring condicional.** O composition root deixa de montar o
  caminho de venda quando as variáveis não estão presentes. O código da spec 002
  continua no repo e a demo local continua rodando, e a imagem de produção sobe
  sem Postgres. Custo: uma spec pequena e um ramo no `main/container.ts`.
- **Remover o código de venda.** Mais enxuto, mas joga fora a prova de que o
  motor sustenta espera por terceiro — que é justamente o que a fase futura vai
  precisar reaproveitar.

> **Impacto no health check do ALB.** Sem banco, `/health/ready` perde seu único
> check. O target group deve apontar para **`/health`** (liveness). Readiness que
> dependesse do WizosCore seria pior: derrubaria o target do ALB quando o Core
> caísse, transformando indisponibilidade de terceiro em indisponibilidade do
> integrador.

## 3. Desenho da arquitetura

```mermaid
flowchart TB
  subgraph KB["Sistema Kabum — master (fonte da verdade)"]
    KBAPP["Carga de catálogo:<br/>artigos, SKUs, preços"]
  end

  subgraph VPC["VPC Kabum — AWS"]
    subgraph PRIV["Subnets privadas · AZ-a (fase 1)"]
      ALB["ALB interno<br/>:443 · health /health"]

      subgraph ECS["ECS Cluster · Fargate ARM64"]
        API["workflow-api<br/>2 tasks · 0,5 vCPU / 1 GB<br/>:3000 · sem banco"]
        ENG["inngest-engine<br/>1 task · 1 vCPU / 2 GB<br/>:8288 · :8289"]
      end

      subgraph DATA["Estado do motor"]
        RDSENG[("RDS PostgreSQL 17<br/>config + histórico de runs")]
        REDIS[("ElastiCache Redis 7.1<br/>fila + estado de run")]
      end

      CORE["EC2 Windows + IIS<br/>WizosCore :443"]
      NLBC["ALB/NLB interno<br/>do Core"]
    end

    subgraph OBS["Plataforma"]
      SM["Secrets Manager"]
      ECR["ECR"]
      CW["CloudWatch Logs<br/>+ Alarms"]
      VPCE["VPC Endpoints<br/>ECR · S3 · Secrets · Logs"]
    end
  end

  KBAPP -->|"HTTPS · 202"| ALB
  ALB --> API
  API -->|"publica evento<br/>:8288"| ENG
  ENG -->|"executa passo<br/>POST /api/inngest<br/>assinado"| API
  ENG --> RDSENG
  ENG --> REDIS
  API -->|"integra catálogo"| NLBC
  NLBC --> CORE
  API -.->|"callback de erro<br/>(callbackUrl do envelope)"| KBAPP
  API --> CW
  ENG --> CW
  API -.-> SM
  ENG -.-> SM
  ECR -.->|"pull da imagem"| API
  ECR -.->|"pull da imagem"| ENG

  classDef ext fill:#fff3e0,stroke:#e65100,color:#000
  classDef run fill:#e3f2fd,stroke:#0d47a1,color:#000
  classDef sto fill:#e8f5e9,stroke:#1b5e20,color:#000
  classDef inf fill:#f3e5f5,stroke:#4a148c,color:#000
  class KBAPP,CORE ext
  class API,ENG,ALB,NLBC run
  class RDSENG,REDIS sto
  class SM,ECR,CW,VPCE inf
```

### Por que o motor durável, se não há mais espera por terceiro

A [spec 003](../003-motor-duravel/spec.md) justificou o modo durável pela venda
suspensa esperando a SEFAZ. **Esse argumento saiu com o escopo** — e seria
desonesto deixá-lo de pé. O modo durável continua necessário por outros três
motivos, todos do catálogo:

1. **Passo memoizado atravessando restart do motor.** Um lote é um passo por
   artigo mais um por SKU — centenas deles. Com motor efêmero (`inngest dev`,
   estado em memória), um restart no meio do lote perde a memoização, e os passos
   já enviados ao Core **voltariam a ser enviados**. Integração duplicada é o
   risco concreto que a durabilidade evita aqui.
2. **Estado de retry.** A política é 4 tentativas por passo, respeitando
   `Retry-After` em 429. Esse agendamento vive na fila do motor; sem ele, um
   retry pendente vira retry perdido.
3. **Histórico de runs.** É o registro de qual SKU falhou, quando e com que
   código — o principal ativo de observabilidade da integração.

### Por que Fargate, e não Lambda

O `inngest-engine` **não pode** ser serverless: é servidor com fila e estado, não
função. Ou seja, uma plataforma de container é necessária de qualquer forma.

Sobre o `workflow-api`, sendo honesto: sem `waitFor` no escopo, cada passo é
curto — limitado por `CORE_TIMEOUT_MS` (10 s) — então Lambda seria
tecnicamente viável. Não é a escolha porque (a) exigiria adaptador para o Fastify,
isto é, mudança de código, e (b) manter dois modelos de implantação quando o
cluster já existe para o motor não compra nada. Na fase futura que cobrirá integração 
de vendas e NF o que exigirá motor com espera.

## 4. Componentes AWS a provisionar

Fase 1, single-AZ. Sizing dimensionado para a premissa **P-21** (volume).

| # | Serviço | Especificação | Por quê |
|---|---|---|---|
| 1 | **ECS Cluster** (Fargate) | 1 cluster, capacity provider `FARGATE` | hospeda os dois services |
| 2 | **ECS Service** `workflow-api` | 2 tasks · 0,5 vCPU · 1024 MB · ARM64 · autoscale 2→6 por CPU 70% | 2 tasks é o mínimo para deploy rolling sem janela; ARM64 (Graviton) reduz custo e a imagem `node:22-alpine` suporta |
| 3 | **ECS Service** `inngest-engine` | **1 task** · 1 vCPU · 2048 MB · ARM64 · sem autoscale | ver **ADR-019**: réplica do motor é decisão de fase 2 |
| 4 | **RDS PostgreSQL** (motor) | 17.x · `db.t4g.medium` · gp3 100 GB · **storage autoscaling ligado** · single-AZ · backup 7 dias | config e histórico de runs; **cresce sem parar** — ver **RF-73**. É o **único** banco da implantação |
| 5 | **ElastiCache for Redis** | 7.1 · `cache.t4g.small` · **cluster mode disabled** · 1 nó · snapshot diário | fila e estado das runs em andamento |
| 6 | **ALB interno** | esquema `internal` · listener 443 (ACM) · target group `:3000`, health check **`/health`** | entrada do Kabum. `/health` e não `/health/ready` — ver §2 |
| 7 | **ECS Service Connect** (ou Cloud Map) | namespace do cluster; nomes `workflow-api` e `inngest-engine` | tráfego motor↔API com DNS estável entre deploys |
| 8 | **ECR** | 2 repositórios: `wizos/workflow-api` e espelho de `inngest/inngest` | espelhar o motor evita rate limit do Docker Hub no `docker pull` do Fargate |
| 9 | **Secrets Manager** | 5 secrets (ver §7) | chaves do Inngest e credenciais; **nenhuma em variável de ambiente em claro** |
| 10 | **CloudWatch Logs** | 2 log groups · retenção 30 dias | a aplicação já emite JSON estruturado — Logs Insights funciona sem parser |
| 11 | **VPC Endpoints** | Interface: `ecr.api`, `ecr.dkr`, `secretsmanager`, `logs`, `monitoring`. Gateway: `s3` | tasks em subnet privada sem depender do NAT para subir |
| 12 | **NAT Gateway** | **provavelmente nenhum** — ver abaixo | |
| 13 | **Security Groups** | 5, conforme §6.2 | |

### Sobre o NAT Gateway

Neste escopo os dois destinos de saída são o **WizosCore** (mesma VPC) e o
`callbackUrl` do envelope — que aponta para quem originou o payload, isto é, o
próprio Kabum. Se ambos são internos, **não há saída para a internet e o NAT não
é necessário**, desde que os VPC endpoints do item 11 existam. Provisione NAT
apenas se o `callbackUrl` puder apontar para fora da VPC (depende de
**PEND-01**).

## 5. Versões e compatibilidade

Verificado com o stack da POC de pé (spec 003, CA-31 a CA-36).

| Componente | Versão | Origem / restrição |
|---|---|---|
| Motor Inngest | `inngest/inngest:v1.43.0` | **fixar tag ou digest** — `latest` num deploy futuro troca o motor sem aviso. Mínimo `v1.4.0`: é a versão que introduziu `--postgres-uri` |
| SDK Inngest (npm) | `inngest@4.16.0` | v4 mudou API em relação a todo exemplo v3 (`triggers` dentro da cfg, `eventType()`, default cloud) |
| Node.js | 22 LTS (`node:22-alpine`) | runtime da imagem; ARM64 e AMD64 disponíveis |
| PostgreSQL (motor) | **17.x** | POC rodou `postgres:17-alpine`. O motor roda as **próprias migrations no boot** — incompatibilidade aparece alto e cedo, no log de start |
| Redis (motor) | **7.x** → ElastiCache 7.1 | POC rodou `redis:7-alpine` |
| TypeScript | 6.x | build apenas; não vai para runtime |

### Três diferenças entre o compose da POC e o gerenciado da AWS

Não são detalhes: cada uma muda o que precisa ser configurado ou validado.

| # | POC (compose) | AWS gerenciado | Ação |
|---|---|---|---|
| 1 | Redis com `--appendonly yes` | ElastiCache **não expõe AOF** nas versões suportadas; durabilidade vem de snapshot + réplica | fase 1 aceita a janela de perda (**P-22**); fase 2 resolve com réplica |
| 2 | `sslmode=disable` no Postgres do motor, Redis em claro | RDS e ElastiCache com TLS em trânsito (`sslmode=require`, `rediss://`) | **validar** que `inngest start` aceita as duas URIs com TLS — **P-23** |
| 3 | Redis nó único e simples | ElastiCache tem modo cluster | provisionar **cluster mode disabled**. Redis Cluster não foi exercitado — **P-24** |

## 6. Rede e acesso

### 6.1 Fluxos e portas

| # | Origem | Destino | Porta | Obrigatório |
|---|---|---|---|---|
| 1 | Kabum (master) | ALB interno | 443 | sim — carga de catálogo |
| 2 | ALB interno | `workflow-api` | 3000 | sim |
| 3 | `workflow-api` | `inngest-engine` | 8288 | sim — publicar evento |
| 4 | **`inngest-engine`** | **`workflow-api`** | **3000** | **sim — executar cada passo** |
| 5 | `inngest-engine` | RDS motor | 5432 | sim |
| 6 | `inngest-engine` | ElastiCache | 6379 | sim |
| 7 | `workflow-api` | WizosCore (IIS) | 443 | sim — destino da integração |
| 8 | `workflow-api` | `callbackUrl` do envelope | 443 | sim — relatório de erro |
| 9 | Operação Wizos/Kabum | painel do motor | 8288 | sim, **restrito** — ver §6.4 |

O fluxo **4** é o que costuma ser esquecido: sem ele o motor sincroniza zero
funções, os dois containers sobem saudáveis e **nada acontece**. É o sintoma
mais caro de diagnosticar desta stack.

### 6.2 Security groups

| SG | Aplicado a | Inbound |
|---|---|---|
| `sg-alb-integrador` | ALB interno | 443 do SG/CIDR do chamador Kabum |
| `sg-workflow-api` | tasks `workflow-api` | 3000 de `sg-alb-integrador` **e de `sg-inngest-engine`** |
| `sg-inngest-engine` | task `inngest-engine` | 8288 de `sg-workflow-api`; 8288 do SG de acesso administrativo |
| `sg-rds-motor` | RDS motor | 5432 **só** de `sg-inngest-engine` |
| `sg-redis` | ElastiCache | 6379 **só** de `sg-inngest-engine` |

Referência **SG-para-SG**, não CIDR: task Fargate troca de IP a cada deploy.

### 6.3 Preciso de API Gateway?

**Não é obrigatório na topologia escolhida** (chamador Kabum na mesma VPC/conta):
o **ALB interno é suficiente** e é o caminho recomendado para a fase 1.

Motivos de não colocar API Gateway agora:

- O contrato é **assíncrono** (`202` imediato). O valor do API Gateway está em
  throttling, cache e transformação — nada disso ajuda um endpoint que só
  enfileira.
- O payload de catálogo é um **lote**. O limite de 10 MB por requisição do API
  Gateway passa a ser um teto de negócio que o ALB não impõe.
- Mais um salto para diagnosticar, sem função na topologia interna.

Provisione API Gateway **se** qualquer uma virar verdade:

| Se… | Então |
|---|---|
| o chamador Kabum ficar **fora** desta VPC/conta | API Gateway **privado** + VPC Link, ou PrivateLink/TGW direto no ALB |
| a chamada vier pela **internet pública** | API Gateway regional + **WAF** + API key/OAuth, ou ALB + WAF |
| a Kabum exigir portal de API, quota por consumidor ou API key gerenciada | API Gateway pelo governo, não pela rede |

> **Pendência PEND-01.** Confirmar com a Kabum onde roda o chamador. Este
> documento modela **mesma VPC**; se for outra conta ou on-premises, o que muda é
> só a borda — ALB, ECS e dados ficam idênticos.

**Autenticação do fluxo de entrada** é requisito independente do API Gateway:
sem ele, a API valida **API key própria** (header) guardada no Secrets Manager,
e o ALB restringe origem por SG. Ver **RF-71**.

### 6.4 Painel do Inngest — não expor

O Inngest self-hosted **não tem autenticação no painel** (declarado no fora de
escopo da [spec 003](../003-motor-duravel/spec.md#5-fora-de-escopo)). Quem
alcança a porta 8288 lê e opera runs.

Escolher uma das duas, nunca deixar aberto:

1. **Recomendado, custo zero:** nenhum listener. Acesso por
   `aws ssm start-session` com port forwarding a partir de um host de
   administração.
2. **Se o time precisar de acesso rotineiro:** segundo ALB **interno** com
   listener 443, alcançável só pela VPN corporativa, autenticação no ALB (OIDC)
   e SG restrito.

## 7. Segredos e configuração

Nada de segredo em variável de ambiente literal na task definition. Use
`secrets`/`valueFrom` apontando para o Secrets Manager.

| Secret | Conteúdo | Consumidor |
|---|---|---|
| `integrador/inngest` | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | **os dois** processos |
| `integrador/db-motor` | `INNGEST_POSTGRES_URI` | `inngest-engine` |
| `integrador/redis` | `INNGEST_REDIS_URI` | `inngest-engine` |
| `integrador/core` | `CORE_API_KEY` | `workflow-api` |
| `integrador/entrada` | API key que o Kabum apresenta | `workflow-api` |

> **As duas chaves do Inngest são o mesmo par nos dois lados.** Divergir faz o
> motor e a API subirem **saudáveis** e o sync falhar **em silêncio** — o painel
> mostra zero apps. Por isso um único secret, lido pelas duas task definitions.
> Formato: **hexadecimal com número par de caracteres**.

### Configuração não sensível (task definition)

| `workflow-api` | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` / `HOST` | `3000` / `0.0.0.0` |
| `TZ` | `America/Sao_Paulo` — a linha de log traz `yyyy-MM-dd HH:mm:ss.SSS` **sem offset**; sem isto o horário sai em UTC |
| `LOG_LEVEL` | `info` |
| `INNGEST_DEV` | **`0`** — modo cloud: valida a assinatura do motor |
| `INNGEST_BASE_URL` | `http://inngest-engine:8288` (Service Connect) |
| `INNGEST_SERVE_PATH` | `/api/inngest` |
| `INNGEST_APP_ID` | `wizos-integrador-kabum` — **não mudar depois de sincronizado**: é a chave que liga as funções ao histórico |
| `CORE_BASE_URL`, `CORE_TIMEOUT_MS` | endpoint do WizosCore · `10000` |
| `CALLBACK_TIMEOUT_MS` | `10000` |
| `DATABASE_URL`, `FISCAL_*`, `VENDA_PRAZO_NOTA`, `ESTOQUE_SEED` | **ausentes** — desligam o caminho de venda (§2) |

| `inngest-engine` | Valor |
|---|---|
| comando | `inngest start --sdk-url http://workflow-api:3000/api/inngest` |
| `--queue-workers` | default `100`; subir só com evidência de fila |

O `--sdk-url` aponta para o **DNS interno**, nunca `localhost`: dentro do
container do motor, `localhost` é ele mesmo.

## 8. Requisitos

### Funcionais

- **RF-70** — Os dois processos DEVEM rodar em ECS Fargate, em subnet privada,
  sem IP público.
- **RF-71** — A entrada HTTP DEVE ser autenticada por API key própria, validada
  pela aplicação, com o valor no Secrets Manager. Restrição por SG **não** conta
  como autenticação.
- **RF-72** — O motor DEVE persistir em RDS PostgreSQL 17 e ElastiCache Redis
  7.x dedicados ao motor (spec 003, RF-60/RF-65).
- **RF-73** — O RDS do motor DEVE ter storage autoscaling e alarme de espaço
  livre: **nada limpa histórico de run**, e ele cresce por passo executado.
- **RF-74** — O painel do motor NÃO DEVE ter listener alcançável fora do caminho
  administrativo de §6.4.
- **RF-75** — `INNGEST_APP_ID` DEVE ser fixo por ambiente e diferente entre
  homologação e produção.
- **RF-76** — A imagem do motor DEVE ser referenciada por tag/digest fixo,
  espelhada no ECR.
- **RF-77** — A implantação NÃO DEVE provisionar banco de dados para a
  aplicação. A imagem implantada DEVE ser a de escopo reduzido de §2, e o health
  check do ALB DEVE apontar para `/health`.

### Não funcionais

- **RNF-20** — Com a imagem de §2 pronta, implantar NÃO DEVE exigir alteração em
  `src/`: toda diferença entre ambientes é variável de ambiente ou secret.
- **RNF-21** — Log em JSON no CloudWatch, com retenção de 30 dias.
- **RNF-22** — Alarmes mínimos: CPU/memória das tasks, `UnHealthyHostCount` do
  ALB, `FreeStorageSpace` e conexões do RDS do motor, `Evictions` e memória do
  Redis, `5XX` no ALB.
- **RNF-23** — Para o histórico de runs, RPO ≤ 5 min e RTO ≤ 1 h (PITR do RDS).
  Para o estado de run em Redis, ver **P-22**.

### Critérios de aceite da implantação

| # | Cenário | Resultado esperado |
|---|---|---|
| CA-40 | Subir os dois services | painel do motor lista **1 app** com as funções de catálogo sincronizadas |
| CA-41 | Chave divergente entre motor e API | reproduzir e confirmar o sintoma (**zero apps**) para o runbook |
| CA-42 | `POST /integracoes/produtos` autenticado | `202`, run concluída, artigos e SKUs registrados no WizosCore |
| CA-43 | `POST /integracoes/precos` autenticado | `202` e run concluída |
| CA-44 | **Restart do service do motor no meio de um lote** | passos já concluídos **não** reexecutam; **zero** integração duplicada no Core |
| CA-45 | SKU rejeitado pelo Core | run segue, **um** callback no `callbackUrl` com o relatório completo |
| CA-46 | Deploy rolling do `workflow-api` | nenhuma requisição perdida; runs em andamento concluem |
| CA-47 | Chamada sem API key | `401`, sem alcançar o motor |
| CA-48 | Painel do motor | inalcançável fora do caminho administrativo |
| CA-49 | Boot sem `DATABASE_URL` | a aplicação sobe e `/health` responde 200 |

O **CA-44** é o que justifica o motor durável neste escopo, e o **CA-49** é o que
prova a imagem de §2.

## 9. Premissas e pendências

| # | Premissa | Risco se errada |
|---|---|---|
| **P-21** | Volume de fase 1 comporta 2 tasks de 0,5 vCPU e instâncias `t4g.medium`/`t4g.small` | **Alto** — sizing é o item que mais depende de informação que ainda não temos. Ver PEND-02 |
| **P-22** | Perder segundos de fila num failover de Redis single-node é aceitável na fase 1 | **Médio** — um lote em andamento pode ter passos reenviados ao Core. Mitigação: réplica (fase 2) |
| **P-23** | `inngest start` aceita `sslmode=require` no Postgres e `rediss://` no Redis | **Médio** — a POC rodou sem TLS. Validar no primeiro deploy de homologação; se falhar, o desvio é TLS opcional na subnet privada |
| **P-24** | ElastiCache **cluster mode disabled** atende; Redis Cluster não foi exercitado | **Médio** — provisionar cluster mode disabled evita o risco |
| **P-25** | WizosCore em EC2 Windows na mesma VPC, alcançável por HTTPS | **Baixo** — decidido |
| **P-27** | O `callbackUrl` do envelope aponta sempre para dentro da VPC | **Médio** — se puder apontar para fora, entra NAT Gateway e revisão de egresso |

| # | Pendência | Bloqueia |
|---|---|---|
| **PEND-01** | Onde roda o chamador Kabum (mesma VPC / outra conta / internet) | desenho da borda, necessidade de API Gateway (§6.3) e de NAT |
| **PEND-02** | Volume esperado: lotes/dia, artigos e SKUs por lote, pico | sizing de tasks, RDS e Redis (P-21) |
| **PEND-05** | Ambiente de homologação: conta separada ou VPC separada | contagem de componentes |
| **PEND-06** | Janela de retenção exigida para histórico de runs | RF-73 e o dimensionamento do RDS do motor |
| **PEND-07** | Quem faz a imagem de escopo reduzido de §2, e quando | **o deploy inteiro** |

> Os identificadores ausentes (`P-26`, `PEND-03`, `PEND-04`) tratavam do emissor
> fiscal e do sentido Wizos→Kabum. Saíram com o escopo; ficam vagos de propósito,
> para não reaproveitar número já citado.

## 10. Fora de escopo na fase 1

Declarado para não confundir "não implementado" com "esquecido".

- **Venda, pedido, nota fiscal e clientes.** Fase futura, spec própria. É o que
  trará de volta o banco da aplicação, o emissor fiscal e o sentido Wizos→Kabum.
- **Multi-AZ e réplica do motor** — §11.
- **Rotação das chaves do Inngest.** O SDK suporta `INNGEST_SIGNING_KEY_FALLBACK`;
  não exercitado.
- **Retenção/expurgo de histórico de run.** RF-73 monitora o crescimento; a
  política de limpeza é decisão de PEND-06.
- **CI/CD.** O build da imagem e o deploy do service não estão especificados aqui.
- **WAF e proteção de borda pública** — só entram se PEND-01 mudar.
- **Autenticação no painel do motor.** O produto não oferece; contornado por rede.

## 11. Evolução para Multi-AZ (fase 2)

O que muda, sem tocar em `src/`:

| Componente | Fase 1 | Fase 2 |
|---|---|---|
| `workflow-api` | 2 tasks, 1 AZ | 2+ tasks distribuídas em 2 AZs |
| `inngest-engine` | 1 task | 2 tasks (o motor escala horizontalmente com Postgres e Redis externos) — validar em homologação antes |
| RDS do motor | single-AZ | **Multi-AZ**, failover automático |
| ElastiCache | 1 nó | primário + réplica em outra AZ, Multi-AZ automático — **é o que substitui o AOF** (P-22) |
| ALB | 2 subnets em 1 AZ | subnets em 2 AZs |

### ADR-019 — Uma task do motor na fase 1

**Decisão.** `inngest-engine` com **1 task**, sem autoscale.

**Alternativa real.** Duas tasks desde o início. A documentação do Inngest declara
escala horizontal por réplicas quando Postgres e Redis são externos — que é
exatamente a topologia aqui.

**Por que não agora.** A POC validou durabilidade com **um** motor (spec 003,
CA-34/CA-35). Réplica introduz uma pergunta que nenhum critério de aceite nosso
respondeu: dois motores dividindo a mesma fila, disputando o mesmo passo. Num
escopo cujo efeito colateral é `POST` no Core, passo executado duas vezes é
integração duplicada. O ganho seria disponibilidade — que a fase 1 já abre mão em
RDS e Redis single-AZ. Subir para duas tasks aqui pagaria o risco sem comprar o
objetivo.

**Custo de reverter.** Baixo: `desiredCount` de 1 para 2. Reversível no console.
A validação (CA-44 com duas tasks) é o trabalho real, e ele cabe na fase 2.

## 12. Checklist de provisionamento

```
Pré-requisito (Wizos)
  [ ] Imagem de escopo reduzido: sem DATABASE_URL, sem FISCAL_* (§2)
  [ ] CA-49 conferido localmente: sobe sem Postgres

Rede
  [ ] VPC + subnets privadas identificadas
  [ ] 5 security groups de §6.2, com referência SG-para-SG
  [ ] VPC endpoints: ecr.api, ecr.dkr, secretsmanager, logs, monitoring, s3
  [ ] NAT Gateway — só se o callbackUrl puder sair da VPC (P-27)

Dados (só o motor)
  [ ] RDS PostgreSQL 17 — storage autoscaling + alarme (RF-73)
  [ ] ElastiCache Redis 7.1 — cluster mode DISABLED (P-24)
  [ ] Testar sslmode=require e rediss:// antes do go-live (P-23)
  [ ] NENHUM RDS para a aplicação (RF-77)

Imagens e segredos
  [ ] ECR: wizos/workflow-api
  [ ] ECR: espelho de inngest/inngest:v1.43.0 (RF-76)
  [ ] 5 secrets de §7 — chaves do Inngest em hex de tamanho PAR
  [ ] Confirmar que as duas task definitions leem o MESMO secret do Inngest

Compute
  [ ] ECS cluster + Service Connect namespace
  [ ] Service workflow-api (2 tasks, ARM64) + autoscaling
  [ ] Service inngest-engine (1 task, ARM64, --sdk-url por DNS interno)
  [ ] ALB interno + certificado ACM + health check /health  (não /health/ready)

Observabilidade e acesso
  [ ] 2 log groups, retenção 30 dias
  [ ] Alarmes de RNF-22
  [ ] Caminho administrativo do painel (§6.4) — e NENHUM listener aberto

Aceite
  [ ] CA-40 a CA-49 conferidos com o ambiente de pé
```
