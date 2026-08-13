# Tasks 003 — Etapas

Spec pequena: quatro etapas, nenhuma em `src/`.

---

## T-15 — Serviços de persistência do motor ✅

`inngest-postgres` e `inngest-redis` no compose, com volumes próprios e sem
porta publicada. Redis com `--appendonly yes`.

**Fecha** RF-60, RF-65 · **Decisões** ADR-019 · **Aceite** CA-32, CA-36

## T-16 — Motor em modo durável ✅

`inngest dev` → `inngest start`, com as quatro variáveis de persistência e
chave. `INNGEST_SDK_URL` interpolada para o desenvolvimento local.

**Fecha** RF-61, RF-62, RF-64 · **Decisões** ADR-018 · **Aceite** CA-31, CA-34, CA-35

## T-17 — Aplicação em modo cloud ✅

`INNGEST_DEV: 0` e as duas chaves no serviço `app`.

**Fecha** RF-63 · **Aceite** CA-33

> Nenhuma linha de `src/` mudou. `main/config.ts` já exigia as chaves quando
> `INNGEST_DEV` é falso — regra escrita na spec 001 para um modo que ainda não
> existia. É a evidência de RNF-16.

## T-18 — Limpeza e documentação ✅

- `docker/postgres/init/01-databases.sql` removido: o database `inngest` no
  servidor da aplicação existia só para a variante que a ADR-019 descartou.
- `.env.example` com as duas chaves e o comando que as gera — nunca valores.
- README: quick start com o passo do `.env`, tabela de serviços, troubleshooting
  do sync silencioso.
- CLAUDE.md: a armadilha da chave divergente.
- Spec 001: ADR-005 marcada como superseded, fora de escopo e RF-25 apontando
  para cá.

**Fecha** RNF-15, RNF-17

---

## Rastreabilidade

| Requisito | Etapa |
|---|---|
| RF-60, RF-65 | T-15 |
| RF-61, RF-62, RF-64 | T-16 |
| RF-63 | T-17 |
| RF-66 (revoga RF-25) | T-16 + ADR-018 |
| RNF-15, RNF-17 | T-18 |
| RNF-16 | consequência, verificada em T-17 |
