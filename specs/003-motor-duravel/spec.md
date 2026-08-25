# Spec 003 — Motor de workflow durável

| | |
|---|---|
| **Status** | ✅ Implementado e aceito — 2026-08-13 |
| **Fase** | POC |
| **Supersede** | [ADR-005](../001-integracao-produtos-precos/plan.md#adr-005--inngest-dev-no-compose-inngest-start-documentado) e o item "Inngest self-hosted durável" do [fora de escopo da spec 001](../001-integracao-produtos-precos/spec.md#7-fora-de-escopo) |
| **Revoga** | **RF-25** (`docker compose up` sem passo manual) — ver ADR-018 |
| **Verificação** | CA-31 a CA-36 conferidos com o stack de pé |

Spec pequena e só de infraestrutura: **nenhuma linha de `src/` muda**. Ela existe
porque inverte uma decisão registrada e revoga um requisito — as duas coisas que
o [SDD deste repo](../README.md) manda escrever antes de fazer.

---

## 1. Objetivo

Os workflows das specs 001 e 002 provaram durabilidade **da execução**: passo
memoizado, retry por passo, espera que sobrevive a restart do *app*.

Tudo isso apoiado num motor que era efêmero. `inngest dev` guarda o estado em
memória, então `docker compose restart inngest` apagava todo o histórico de runs
— e teria matado qualquer venda suspensa esperando a SEFAZ.

Para uma POC de catálogo isso era aceitável e estava declarado. Para o workflow
de venda deixou de ser: **uma run pode ficar suspensa por minutos**, e nesse
intervalo o motor é o único lugar onde aquele estado existe.

A pergunta desta spec é uma só:

> Se o **motor** cair no meio de uma espera, a venda sobrevive?

## 2. Requisitos funcionais

- **RF-60** — O motor DEVE persistir configuração e histórico em **Postgres**, e
  fila e estado de run em **Redis**, ambos serviços dedicados.
- **RF-61** — QUANDO o container do motor reinicia, o histórico de runs DEVE
  continuar disponível no painel.
- **RF-62** — QUANDO o container do motor reinicia com uma run **suspensa**, a
  espera DEVE sobreviver e continuar acordável pelo sinal correlacionado.
- **RF-63** — A aplicação DEVE operar em modo cloud (`INNGEST_DEV=0`),
  validando a assinatura das requisições que o motor faz ao `/api/inngest`.
- **RF-64** — `INNGEST_EVENT_KEY` e `INNGEST_SIGNING_KEY` DEVEM ser obrigatórias
  e **sem default**: ausência derruba o `docker compose up` nomeando a variável.
- **RF-65** — O estado do motor DEVE viver em volumes próprios, distintos do
  volume de dados da aplicação.
- **RF-66** — ~~RF-25~~ está **revogado**: `docker compose up` passa a exigir um
  `.env`. Ver [ADR-018](plan.md#adr-018--inngest-start-como-único-modo).

## 3. Requisitos não funcionais

- **RNF-15** — Nenhuma chave commitada. O `.env.example` traz o comando que as
  gera, não valores.
- **RNF-16** — Zero alteração em `src/`. Se o modo durável exigisse mudança de
  código, seria sinal de que o SDK estava vazando para dentro da aplicação.
- **RNF-17** — `npm run check` continua verde sem tocar em teste.

## 4. Critérios de aceite

Todos conferidos em 2026-08-13.

| # | Cenário | Resultado esperado | |
|---|---|---|---|
| CA-31 | `docker compose up` sem `.env` | falha nomeando `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY`, sem subir nada | ✅ |
| CA-32 | Boot do motor | log confirma `initialized database db=postgres`, `ran database migrations` e `using external redis` | ✅ |
| CA-33 | Venda completa em modo cloud | 202 → nota autorizada → estoque baixado, **zero** erro de assinatura no app | ✅ |
| CA-34 | `docker compose restart inngest` | as 4 runs anteriores continuam no painel, com os mesmos status | ✅ |
| CA-35 | Run **suspensa** antes do restart do motor | continua `WAITING` depois dele, e o webhook a acorda: nota registrada e 2 movimentos de estoque | ✅ |
| CA-36 | Volumes | `inngest-postgres-data` e `inngest-redis-data` existem à parte de `postgres-data` | ✅ |

O CA-35 é o que justifica a spec. Os demais são o encanamento que o torna possível.

### Evidência do CA-35

```
run 01KZXKKPZKZ6496RD0QG8QS4QC
  WAITING  WAIT_FOR_EVENT  aguardar-nota-fiscal | "SUMIR-DURAVEL-004" == async.data.vendaId
          ↓ docker compose restart inngest
  ainda WAITING, com a mesma expressão de correlação
          ↓ POST /integracoes/vendas/nota-fiscal
  nota AUTORIZADA · 2 movimentos de estoque
```

## 5. Fora de escopo

- **Alta disponibilidade.** Um container de cada. Réplica do motor, failover de
  Postgres e Redis Sentinel/Cluster são decisões de produção, não de POC.
- **Backup e retenção.** Nada limpa histórico de run. Em produção isso cresce.
- **Rotação de chaves.** O SDK suporta `INNGEST_SIGNING_KEY_FALLBACK`; não é
  exercitado aqui.
- **TLS entre motor e app.** Tráfego interno do compose, em claro.
- **Autenticação no painel.** `localhost:8288` continua aberto.
- **Migrar o histórico do modo efêmero.** Não existia — era em memória.

## 6. Premissas

| # | Premissa | Risco se errada |
|---|---|---|
| **P-18** | Postgres 17 e Redis 7 são versões suportadas pela imagem `inngest/inngest` usada | Médio — o motor roda as próprias migrations no boot; incompatibilidade aparece ali, alto e cedo |
| **P-19** | `--appendonly yes` basta para o Redis não perder fila num restart limpo | Médio — num kill -9 a última fração de segundo pode se perder; produção usaria `appendfsync always` ou réplica |
| **P-20** | Chaves em hex sem prefixo são aceitas pelos dois lados | Baixo — verificado: o SDK aceita com ou sem `signkey-<env>-`, e o motor exige hex de tamanho par |

## 7. Custo assumido

O que ficou pior, para ser honesto sobre a troca:

| | Antes (`inngest dev`) | Agora (`inngest start`) |
|---|---|---|
| Subir | um comando | `cp .env.example .env` + gerar duas chaves |
| Containers | 6 | 8 |
| Boot do motor | imediato | migrations do Postgres primeiro |
| Assinatura | desligada | validada — chave errada vira 401 silencioso no sync |

O último é o que mais custa a diagnosticar: com a chave errada, o app sobe
saudável, o motor sobe saudável, e **nada** acontece. O sintoma é `apps` vazio no
painel. Está no roteiro de troubleshooting do [README](../../README.md).
