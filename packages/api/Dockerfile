FROM node:20-bullseye-slim AS builder

WORKDIR /app

COPY package*.json ./
COPY turbo.json ./
COPY packages/api/package*.json ./packages/api/
COPY packages/types/package*.json ./packages/types/

RUN npm ci --workspaces --include-workspace-root

COPY . .

RUN npm run db:generate
RUN npx turbo run build --filter=@instamart/api...

# Drop dev dependencies from the runtime image (prisma is a runtime dependency
# because the container runs `prisma migrate deploy` on boot).
RUN npm prune --omit=dev --workspaces --include-workspace-root

FROM node:20-bullseye-slim AS runner

WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/api/dist ./packages/api/dist
COPY --from=builder --chown=node:node /app/packages/api/package.json ./packages/api/
COPY --from=builder --chown=node:node /app/packages/api/prisma ./packages/api/prisma
COPY --from=builder --chown=node:node /app/packages/types/dist ./packages/types/dist
COPY --from=builder --chown=node:node /app/packages/types/package.json ./packages/types/

# Local-disk upload fallback needs a writable directory owned by the runtime user.
RUN mkdir -p /app/packages/api/uploads && chown -R node:node /app/packages/api/uploads

WORKDIR /app/packages/api

USER node

EXPOSE 4000

# Apply pending migrations before booting (safe no-op when up to date)
CMD ["sh", "-c", "npm run db:deploy && node dist/index.js"]