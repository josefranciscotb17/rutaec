# Despliegue con Docker

RutaEC se publica como una sola imagen de Docker. La base de datos es SQLite y vive en un volumen, así que no hace falta un servidor de base de datos aparte.

## Qué guarda cada volumen

| Ruta en el contenedor | Qué contiene | Si se pierde |
|---|---|---|
| `/data` | `rutaec.db` (la base), `backups/` y `.secret` (firma de las sesiones) | Se pierden todos los datos y se cierran las sesiones |
| `/app/uploads` | Fotos de buses, logos (`public/`) y comprobantes de pago (`private/`) | Se pierden las imágenes y los comprobantes |

Si el servicio solo permite **un** volumen, móntalo en `/data` y define `UPLOADS_DIR=/data/uploads`: así todo queda en el mismo disco.

## Variables

| Variable | Valor | Para qué |
|---|---|---|
| `BASE_URL` | `https://tu-dominio` | Dirección pública. La usan el QR de cada boleto y los enlaces de los correos |
| `DEMO_MODE` | `true` o `false` | Con base vacía, el primer arranque carga los datos de demostración |
| `JWT_SECRET` | Opcional | Si no se define, la app crea uno aleatorio en `/data/.secret`. **Nunca uses un valor conocido** |
| `PORT` | `3000` | Puerto interno (los servicios en la nube suelen fijarlo solos) |
| `UPLOADS_DIR` | `/data/uploads` | Solo si hay un único volumen |
| `SMTP_*` | Opcional | Correos reales; sin ellos, los correos quedan en Auditoría |

## En tu computador (Docker Desktop)

```bash
git switch main && git pull
docker compose up -d --build        # construye la imagen y arranca
docker compose ps                   # debe decir "healthy" después de unos segundos
```

Abre `http://localhost:3000`. Las cuentas de demostración usan la contraseña `Demo1234!`.

| Tarea | Comando |
|---|---|
| Ver el registro | `docker compose logs -f` |
| Respaldo de la base | `docker compose exec rutaec npm run db:backup` |
| Volver a los datos de demostración | `docker compose exec rutaec npm run db:reset` |
| Escenario de la defensa | `docker compose exec rutaec npm run db:defensa` |
| Actualizar a una versión nueva | `git pull && docker compose up -d --build` (los volúmenes se conservan) |
| Apagar | `docker compose down` (no borra los volúmenes) |
| Borrar todo, incluidos los datos | `docker compose down -v` |

El escáner QR del celular necesita HTTPS. En la red local, `http://IP-del-computador:3000` abre el sitio, pero la cámara no se activa; para la demo con el celular usa el despliegue en la nube o un túnel HTTPS.

## En la nube (con HTTPS)

Sirve cualquier servicio que construya desde un `Dockerfile` y ofrezca un **disco o volumen persistente**: Railway, Render o Fly.io, por ejemplo. Sin volumen, la base se borra en cada reinicio. Revisa el plan del servicio antes de empezar, porque los planes gratuitos cambian.

Pasos generales:

1. Crea un servicio nuevo desde el repositorio de GitHub (rama `main`). El servicio detecta el `Dockerfile`.
2. Agrega un volumen montado en `/data` y define `UPLOADS_DIR=/data/uploads`.
3. Define `BASE_URL` con la dirección HTTPS que te asigna el servicio y `DEMO_MODE=true` para la defensa.
4. Despliega. El chequeo de salud es `GET /api/health`.
5. Abre la dirección HTTPS, entra con `admin@rutaec.test` y prueba el escáner desde el celular.

Para actualizar, fusiona en `main`: el servicio vuelve a construir la imagen y conserva el volumen.

## Control de cambios

El despliegue de una versión se hace después de fusionar `release/X.Y.Z` en `main` y crear su tag. Un cambio en `Dockerfile`, `docker-compose.yml` o en esta guía es un cambio del repositorio y pasa por una solicitud de cambio como cualquier otro.
