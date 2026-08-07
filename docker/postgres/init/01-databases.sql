-- Roda uma única vez, na criação do volume.
--
-- O banco `poc` vem de POSTGRES_DB. Este script cria o `inngest` à parte, para a
-- variante self-hosted durável (`inngest start --postgres-uri`) ter onde gravar
-- sem compartilhar schema com a aplicação. Ver o bloco comentado no
-- docker-compose.yml.
--
-- Nenhuma tabela aqui de propósito: nesta fase o banco sobe provisionado e não é
-- usado pelos workflows (ADR-006). Migration entra com o primeiro caso de uso que
-- precise persistir algo.

SELECT 'CREATE DATABASE inngest'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'inngest')\gexec
