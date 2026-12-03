# Hosted Gluely: MCP over HTTP, one private folder per token.
#   docker build -t gluely .
#   docker run -p 8787:8787 -e GLUELY_TOKENS=one-long-random-token -v gluely-data:/data gluely
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY bin ./bin
COPY src ./src
ENV GLUELY_DATA=/data
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1
CMD ["node", "bin/gluely.js", "serve", "--port", "8787"]
