# Stage 1: Build Backend (Modular Monolith)
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY apps/api-monolith ./apps/api-monolith
COPY apps/web-client/package.json ./apps/web-client/package.json
COPY libs ./libs

RUN npm install --ignore-scripts
RUN npm run build:api

# Stage 2: Production Runtime
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json ./
COPY apps/web-client/package.json ./apps/web-client/package.json
RUN npm install --omit=dev --ignore-scripts

COPY --from=builder /app/dist ./dist

EXPOSE 3000
CMD ["node", "dist/apps/api-monolith/src/main.js"]
