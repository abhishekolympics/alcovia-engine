# One image: Nest API + the built admin (served by Nest, same origin).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY admin/package.json admin/
# The in-memory MongoDB is only for tests; skip its binary download in the image build.
ENV MONGOMS_DISABLE_POSTINSTALL=1
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/api
EXPOSE 3000
CMD ["node", "dist/main.js"]
