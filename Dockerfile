FROM node:26.13.1-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@10.34.10
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm build
RUN pnpm --filter @derby/server deploy --legacy --prod /runtime

FROM node:26.13.1-bookworm-slim AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 PHOTO_STORAGE_DIR=/var/lib/derby/photos
WORKDIR /app
COPY --from=build --chown=node:node /runtime/node_modules ./apps/server/node_modules
COPY --from=build --chown=node:node /app/apps/server/dist ./apps/server/dist
COPY --from=build --chown=node:node /app/apps/web/dist ./apps/web/dist
RUN mkdir -p /var/lib/derby/photos && chown -R node:node /var/lib/derby
VOLUME ["/var/lib/derby/photos"]
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://localhost:'+process.env.PORT+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/server/dist/main.js"]
