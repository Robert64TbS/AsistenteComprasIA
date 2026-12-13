# Imagen de desarrollo: solo Node + pnpm. El código se monta desde el host (hot reload)
# y las dependencias viven en volúmenes. Los Dockerfiles de producción son de la Fase 12.
FROM node:22-alpine

RUN corepack enable && corepack prepare pnpm@10.28.0 --activate

WORKDIR /app
