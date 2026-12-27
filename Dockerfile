FROM node:22-alpine
WORKDIR /app
COPY package.json Procfile railway.json ./
COPY src ./src
COPY public ./public
COPY site ./site
RUN mkdir -p /app/data
ENV NODE_ENV=production PORT=8080 BOOMBOT_HOSTED=1
EXPOSE 8080
CMD ["node", "src/app.js"]
