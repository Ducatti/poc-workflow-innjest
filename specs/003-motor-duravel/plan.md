# Plan 003 — Desenho técnico

Como a [spec.md](spec.md) será implementada. Etapas em [tasks.md](tasks.md).

**Base verificada** — imagem `inngest/inngest`, subcomando `inngest start`,
consultado no próprio binário (`inngest start --help`) e não em exemplo de blog:

```
--postgres-uri string   PostgreSQL database URI for configuration and history
                        persistence. Defaults to SQLite database.
--redis-uri string      Redis server URI for external queue and run state.
                        Defaults to self-contained, in-memory Redis server.
--signing-key string    Must be hex string with even number of chars
--sdk-url string, -u    App serve URLs to sync
```

Como flags, viram env: `INNGEST_POSTGRES_URI`, `INNGEST_REDIS_URI`,
`INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`.

Repare no "Defaults to SQLite" e no "self-contained, in-memory Redis": o
`inngest start` **já é** durável por default via SQLite, mas com o estado dentro
do container. Sem volume, é durabilidade que some no `docker compose down`.

---

## 1. Visão

```mermaid
flowchart LR
  subgraph app[aplicação]
    A[app :3000] --> P[(postgres<br/>venda, estoque)]
  end
  subgraph motor[motor de workflow]
    I[inngest :8288] --> IP[(inngest-postgres<br/>runs, histórico)]
    I --> IR[(inngest-redis<br/>fila, estado)]
  end
  A -->|send| I
  I -->|POST /api/inngest<br/>assinado| A
```

Duas caixas que não compartilham nada além da rede. A seta de volta agora é
**assinada**: em modo cloud o SDK valida `X-Inngest-Signature` antes de executar
qualquer passo.

## 2. Decisões

### ADR-018 — `inngest start` como único modo

**Contexto.** A [ADR-005](../001-integracao-produtos-precos/plan.md#adr-005--inngest-dev-no-compose-inngest-start-documentado)
escolheu `inngest dev` porque a spec 001 precisava de "um comando, sem passo
manual" (RF-25), e o estado efêmero era irrelevante para um workflow que só
empurra dados: a run dura segundos e, se sumir, reenvia-se o lote.

A spec 002 mudou o fato debaixo dessa decisão. Uma venda fica **suspensa
esperando a SEFAZ**, e nesse intervalo o motor é o único lugar onde aquele estado
existe. Motor efêmero ali não é inconveniência de demo: é venda perdida, com
documento fiscal possivelmente já autorizado do outro lado.

**Decisão.** `inngest start` no compose, com Postgres e Redis. Modo efêmero fica
como bloco comentado — a exata inversão do que era antes.

**O que isso custa, explicitamente.** `INNGEST_EVENT_KEY` e
`INNGEST_SIGNING_KEY` passam a ser obrigatórias, e **RF-25 é revogado**: não há
mais "um comando sem passo manual". Consideramos três saídas:

| Alternativa | Por que não |
|---|---|
| Chaves fixas no `docker-compose.yml` | mantinha RF-25 e um comando só, ao custo de segredo commitado. Num repo que é referência de padrão, é o exemplo errado — e alguém copia para produção. |
| Os dois modos, com `--profile durable` | mantinha RF-25 no caminho default, mas deixava dois caminhos vivos: a demo rodaria no efêmero e o cenário que a spec 002 mais precisa provar ficaria no caminho que ninguém exercita. |
| Gerar as chaves num script de bootstrap | esconde o passo manual em vez de eliminá-lo, e acrescenta um script para manter. |

Preferimos **revogar RF-25 em voz alta**. Um `cp .env.example .env` mais dois
`openssl rand -hex` é um passo manual honesto; segredo commitado é um passo
manual escondido que vira incidente depois.

**Custo de reverter.** Baixo — o bloco comentado no fim do compose é literalmente
o `docker-compose` anterior.

---

### ADR-019 — Postgres e Redis próprios do motor

**Contexto.** O bloco que a spec 001 deixou comentado apontava para
`postgres://poc:poc@postgres:5432/inngest` — o **mesmo servidor** da aplicação,
outro database. Um container a menos.

**Decisão.** Serviços dedicados: `inngest-postgres` e `inngest-redis`, com
volumes próprios e sem porta publicada.

**Racional.** São cargas de natureza oposta. O motor escreve estado a **cada
passo** de **cada run** — num lote de 500 SKUs isso é milhares de escritas
pequenas em rajada. A aplicação faz transações de venda que precisam de latência
previsível. Compartilhar servidor faz o pico de um virar a lentidão do outro,
disputando as mesmas conexões do mesmo pool.

Tem também o lado operacional, que aparece cedo numa POC: com o mesmo servidor,
`docker compose down -v` para "limpar as vendas de teste" apaga o histórico de
execução junto — justamente a evidência que se estava tentando examinar.

**Sem porta publicada** de propósito: ninguém de fora precisa falar com o estado
do motor, e publicar colidiria com o `5432` da aplicação.

**Trade-off.** Dois containers e ~40MB a mais. Numa POC que já roda oito
serviços, é ruído.

**Alternativa rejeitada.** Deixar o `inngest start` no default de SQLite, com um
volume no diretório do container. Funciona e é o mais simples de todos — mas não
exercita o desenho que iria para produção, que é onde SQLite não vai.

---

## 3. Estrutura

`+` novo, `~` alterado, `-` removido. **Nada em `src/`.**

```
~ docker-compose.yml
    + inngest-postgres      Postgres dedicado, volume próprio, sem porta
    + inngest-redis         Redis com appendonly, volume próprio
    ~ inngest               `inngest start` + as quatro env de persistência/chave
    ~ app                   INNGEST_DEV=0 + as duas chaves
    ~ volumes               + inngest-postgres-data, + inngest-redis-data
- docker/postgres/init/01-databases.sql
    o database `inngest` no servidor da aplicação existia só para a variante
    que a ADR-019 acabou de descartar
~ .env.example              as duas chaves, com o comando que as gera
~ README.md, ~ CLAUDE.md
~ specs/001-…/plan.md       ADR-005 marcada como superseded
~ specs/001-…/spec.md       fora de escopo e RF-25 apontando para cá
```

## 4. Configuração

| Env | Onde | Obrigatória |
|---|---|---|
| `INNGEST_EVENT_KEY` | motor **e** app | **sim**, sem default |
| `INNGEST_SIGNING_KEY` | motor **e** app | **sim**, sem default |
| `INNGEST_POSTGRES_URI` | motor | fixa no compose |
| `INNGEST_REDIS_URI` | motor | fixa no compose |
| `INNGEST_SDK_URL` | motor | default `http://app:3000/api/inngest` |
| `INNGEST_DEV` | app | `0` no compose |

As duas chaves usam `${VAR:?mensagem}`, então o `up` falha nomeando a variável em
vez de subir um motor que não conversa com ninguém.

`INNGEST_SDK_URL` é interpolada para o desenvolvimento local: rodando
`npm run dev` no host, o motor precisa sincronizar com
`http://host.docker.internal:3000/api/inngest`, e não com o DNS do container.

**`main/config.ts` não muda.** Ele já exigia as duas chaves quando `INNGEST_DEV`
é falso — regra escrita na spec 001 para um modo que ainda não existia, e que
agora simplesmente passou a valer. É a evidência de RNF-16: o modo durável não
tocou em uma linha de `src/`.

## 5. Verificação

Sem teste automatizado novo: não há código novo, e o que esta spec muda só se
observa com os containers de pé. Os critérios estão em
[spec.md §4](spec.md#4-critérios-de-aceite), e o roteiro é curto o bastante para
caber ali.

O que faz o CA-35 ser convincente é a ordem: a run precisa estar **suspensa
antes** do `restart inngest`, e ser acordada **depois** dele. Uma run disparada
depois do restart não prova nada.

## 6. Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| Chave divergente entre motor e app | **Alto e silencioso**: os dois sobem saudáveis e o sync falha; sintoma é `apps` vazio no painel | Ambos leem a **mesma** variável do `.env`; troubleshooting no README |
| Alguém commitar o `.env` | Alto | `.env` está no `.gitignore`; `.env.example` traz o comando, não valores |
| Redis perder a fila num kill abrupto | Médio | `--appendonly yes` (premissa P-19); produção usaria `appendfsync always` ou réplica |
| Histórico de runs crescer sem limite | Baixo na POC | Declarado fora de escopo |
| Migrations do motor falharem numa versão futura da imagem | Médio | Falham alto no boot, antes de aceitar tráfego |
