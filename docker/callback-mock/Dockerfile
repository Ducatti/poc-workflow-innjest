# Cliente falso da POC: recebe o callback de erro. Zero dependência.
#
# O contexto de build é `./docker`, e não este diretório: o `mock-log.mjs` é
# compartilhado pelos três mocks e precisa estar alcançável pelo COPY.
FROM node:22-alpine

WORKDIR /app

COPY mock-log.mjs ./
COPY callback-mock/server.mjs ./

USER node

EXPOSE 8081

HEALTHCHECK --interval=10s --timeout=3s --start-period=3s --retries=3 \
    CMD node -e "fetch('http://localhost:8081/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.mjs"]
