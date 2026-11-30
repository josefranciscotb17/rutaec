# RutaEC · imagen de producción (HU-51). Node 22.13+ trae SQLite integrado: no hace falta compilar nada.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production

# 1) Dependencias. --ignore-scripts porque el postinstall necesita el código, que se copia en el paso 2.
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# 2) Código y lector de QR (jsQR) para el escáner del bus
COPY . .
RUN mkdir -p public/vendor /data uploads/public uploads/private \
    && node scripts/postinstall.js && test -s public/vendor/jsQR.js \
    && chown -R node:node /data uploads

# 3) Datos persistentes: la base SQLite y el secreto de sesiones en /data; fotos y comprobantes en /app/uploads
ENV PORT=3000 DATA_DIR=/data DEMO_MODE=true
VOLUME ["/data", "/app/uploads"]
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]
