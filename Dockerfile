# AUD-ARQ-04/CONT-02: imagen del API, versionada (antes no existia ninguna). Build desde la raiz
# del monorepo porque el API depende del workspace root (npm workspaces hoistea node_modules).
FROM node:20-alpine AS base
WORKDIR /app

# Copiar solo los manifests primero -> cachea `npm install` mientras no cambien las dependencias.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/mobile/package.json apps/mobile/package.json
RUN npm ci --omit=dev --workspace=apps/api --ignore-scripts

COPY apps/api apps/api
COPY packages/branding packages/branding
COPY db db

ENV NODE_ENV=production
ENV PORT=4000
EXPOSE 4000

# scripts/supervisor.mjs no viaja en la imagen (es para el host); en el contenedor el
# orquestador del despliegue (Cloud Run / Kubernetes / docker-compose restart:unless-stopped)
# cumple el mismo rol de "reiniciar si se cae".
CMD ["node", "apps/api/src/index.js"]
