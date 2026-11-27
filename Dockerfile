# Stage 1: Build Vue 3 frontend
FROM node:22-alpine AS build-stage
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY client ./client
RUN npm run build

# Stage 2: Production runtime (Node.js + Docker CLI & Compose plugin)
FROM node:22-alpine AS production-stage
WORKDIR /app

RUN apk add --no-cache docker-cli docker-cli-compose

ENV NODE_ENV=production
ENV PORT=3000

COPY package*.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY --from=build-stage /app/client/dist ./client/dist

EXPOSE 3000

CMD ["node", "server/index.js"]
