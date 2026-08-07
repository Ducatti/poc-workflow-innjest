# Specs

Spec-Driven Development. A spec é escrita e revisada **antes** do código, e
continua sendo a fonte da verdade depois — código que divergir da spec é bug em um
dos dois.

## Estrutura

```
specs/<NNN>-<slug>/
├── spec.md          O QUE e POR QUÊ — requisitos, critérios de aceite, premissas
├── plan.md          COMO — arquitetura, ADRs, estrutura de arquivos, riscos
├── tasks.md         EM QUE ORDEM — etapas verificáveis, rastreadas aos requisitos
├── contracts/       fronteiras exatas — HTTP, eventos, APIs externas, invariantes
└── demo.md          roteiro de aceite manual (escrito na última etapa)
```

## Ordem de leitura

Chegando agora: `spec.md` → `plan.md` (seção 3, as ADRs) → `tasks.md`.
Implementando uma etapa: `tasks.md` para o passo a passo, `contracts/` para o
formato exato.

## Regras

- **Requisito tem id** (`RF-nn`, `RNF-nn`, `CA-nn`, `INV-*`) e é citado pela
  etapa que o fecha. Requisito sem etapa é buraco de planejamento; etapa sem
  requisito é escopo inventado.
- **Premissa é declarada, não escondida.** O que foi assumido por falta de
  informação vive numa tabela com o risco de estar errado e o arquivo onde a
  correção acontece.
- **Decisão com alternativa real vira ADR**, com o custo de reverter. Decisão
  óbvia não vira ADR — é só código.
- **Fora de escopo é explícito**, para não confundir "não implementado" com
  "esquecido".
- **`contracts/` fecha ambiguidade.** Se dois desenvolvedores podem ler o campo de
  formas diferentes, ele está subespecificado.
- **A spec acompanha o código.** Mudou o comportamento? Atualiza a spec no mesmo
  commit.

## Índice

| # | Spec | Status |
|---|---|---|
| 001 | [Integração de Produtos e Tabelas de Preço via Inngest](001-integracao-produtos-precos/spec.md) | ✅ Implementado e aceito |
