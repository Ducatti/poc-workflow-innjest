# Build stage
FROM node:22-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies.
# --ignore-scripts: o `prepare` do package.json roda `husky install`, que instala
# git hooks. Numa imagem não há repositório git, e no estágio de runtime o husky
# nem está presente (--omit=dev) — sem esta flag o build falha com exit 127.
RUN npm ci --ignore-scripts

# Copy source code
COPY src ./src
# tsconfig.build.json é o que `npm run build` usa (exclui os testes do dist/);
# ele estende tsconfig.json, então os dois precisam estar aqui.
COPY tsconfig.json tsconfig.build.json ./

# Build TypeScript
RUN npm run build

# Runtime stage
FROM node:22-alpine

WORKDIR /app

# Create non-root user for security
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

# Copy package files
COPY package*.json ./

# Install only production dependencies
RUN npm ci --omit=dev --ignore-scripts && \
    npm cache clean --force

# Copy compiled application from builder stage
COPY --from=builder --chown=nodejs:nodejs /app/dist ./dist

# Switch to non-root user
USER nodejs

# Expose port
EXPOSE 3000

# Health check.
# `fetch` e não `http.get`: sem consumir o corpo da resposta, o socket fica aberto
# até o keep-alive do Fastify (~72s) e o processo não termina — o healthcheck
# estourava o timeout e o container reportava unhealthy mesmo com a API de pé.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Start application
CMD ["node", "dist/main/main.js"]
