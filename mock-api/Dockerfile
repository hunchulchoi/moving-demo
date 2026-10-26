FROM node:24.22.1-alpine
WORKDIR /app
COPY package.json ./
COPY server.mjs ./
COPY data ./data
COPY lib ./lib
ENV PORT=8787
EXPOSE 8787
CMD ["node", "server.mjs"]
