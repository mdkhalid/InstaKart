FROM node:20-bullseye-slim AS builder

WORKDIR /app

COPY package*.json ./
COPY turbo.json ./
COPY apps/web/package*.json ./apps/web/
COPY packages/api/package*.json ./packages/api/
COPY packages/types/package*.json ./packages/types/

RUN npm ci --workspaces --include-workspace-root

COPY . .

# NEXT_PUBLIC_* vars are inlined at build time — pass them as build args
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_SOCKET_URL=http://localhost:4000
ARG NEXT_PUBLIC_RAZORPAY_KEY_ID
ARG NEXT_PUBLIC_TAX_RATE=0.05
ARG NEXT_PUBLIC_ISSUE_WINDOW_MINUTES=10
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_SOCKET_URL=$NEXT_PUBLIC_SOCKET_URL \
    NEXT_PUBLIC_RAZORPAY_KEY_ID=$NEXT_PUBLIC_RAZORPAY_KEY_ID \
    NEXT_PUBLIC_TAX_RATE=$NEXT_PUBLIC_TAX_RATE \
    NEXT_PUBLIC_ISSUE_WINDOW_MINUTES=$NEXT_PUBLIC_ISSUE_WINDOW_MINUTES

RUN npx turbo run build --filter=@instamart/web

FROM node:20-bullseye-slim AS runner

WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=builder --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=node:node /app/apps/web/public ./apps/web/public

EXPOSE 3000

USER node

CMD ["node", "apps/web/server.js"]