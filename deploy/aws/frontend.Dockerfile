FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# An empty base URL makes browser API calls relative to the HTTPS site.
ENV NEXT_PUBLIC_API_URL=""
ARG NEXT_PUBLIC_CHAT_ONLY=false
ENV NEXT_PUBLIC_CHAT_ONLY=$NEXT_PUBLIC_CHAT_ONLY
ARG NEXT_PUBLIC_SHOW_FULL_SITE=false
ENV NEXT_PUBLIC_SHOW_FULL_SITE=$NEXT_PUBLIC_SHOW_FULL_SITE
RUN npm run build
RUN npm prune --omit=dev

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/next.config.mjs ./
RUN mkdir -p /app/data && chown node:node /app/data && chmod 700 /app/data
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0"]
