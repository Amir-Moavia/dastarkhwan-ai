# Build stage
FROM node:22-slim AS build

WORKDIR /app/backend

COPY backend/package.json backend/package-lock.json ./
RUN npm ci

COPY backend/tsconfig.json ./
COPY backend/src ./src

RUN npm run build


# Production stage
FROM node:22-slim AS production

ENV NODE_ENV=production
WORKDIR /app/backend

COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/backend/dist ./dist

# Keep datasets at /app/data for dataService.ts
WORKDIR /app
COPY data ./data

EXPOSE 8080

CMD ["node", "backend/dist/index.js"]
