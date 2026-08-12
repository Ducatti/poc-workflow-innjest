# Core falso da POC. Zero dependência, então nada de npm install nem build.
FROM node:22-alpine

WORKDIR /app

COPY server.mjs ./

USER node

EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=3s --start-period=3s --retries=3 \
    CMD node -e "fetch('http://localhost:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.mjs"]
