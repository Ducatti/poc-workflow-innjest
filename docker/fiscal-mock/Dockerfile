# Autorizador fiscal falso da POC: aceita a solicitação e devolve a nota depois,
# por webhook. Zero dependência.
FROM node:22-alpine

WORKDIR /app

COPY server.mjs ./

USER node

EXPOSE 8082

HEALTHCHECK --interval=10s --timeout=3s --start-period=3s --retries=3 \
    CMD node -e "fetch('http://localhost:8082/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.mjs"]
