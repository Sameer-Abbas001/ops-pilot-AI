FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 OPS_STANDALONE_BUILD=true NEXT_PUBLIC_API_URL=""
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --prefer-offline
COPY . .
ARG NEXT_PUBLIC_CHAT_ONLY=false
ENV NEXT_PUBLIC_CHAT_ONLY=$NEXT_PUBLIC_CHAT_ONLY NEXT_PUBLIC_SHOW_FULL_SITE=true
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
RUN mkdir -p /app/data && chown node:node /app/data && chmod 700 /app/data
USER node
EXPOSE 3000
CMD ["node", "server.js"]
