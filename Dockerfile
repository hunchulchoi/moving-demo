FROM node:24.22.1-alpine AS build
WORKDIR /app
COPY package.json ./
COPY .gitignore ./
COPY scripts ./scripts
COPY src ./src
COPY public ./public
RUN node scripts/build.mjs

FROM nginx:1.29-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
