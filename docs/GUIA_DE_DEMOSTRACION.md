# Guion de demostración (defensa v0.6.0)

Duración sugerida: **15 minutos**. Todas las cuentas usan la contraseña `Demo1234!`.

Antes de empezar:

1. `git switch main && git pull && npm install`
2. `npm run db:defensa` (seed normal más el escenario de defensa)
3. `npm run db:backup` (copia para volver al punto de partida en segundos)
4. `npm start` y abrir el sitio en el computador y en el celular. El escáner del chofer necesita HTTPS o `localhost`.

## Lista de verificación previa

- [ ] `npm test` muestra todas las pruebas en verde, incluida la matriz de autorización.
- [ ] El sitio abre en `http://localhost:3000` y el celular entra por la red local o por un túnel HTTPS.
- [ ] En GitHub están abiertos: un issue de solicitud de cambio, su PR fusionado y la regla de protección de `main`.
- [ ] La plataforma de control de cambios del equipo muestra el mismo issue con su estado.

## Recorrido (15 minutos)

| Min | Rol / cuenta | Qué se muestra | Historia |
|---|---|---|---|
| 0–2 | Control de cambios | Issue con la plantilla de solicitud de cambio → análisis de impacto → aprobación del comité → rama `feature/HU-NN-…` → PR con revisión → fusión → `CHANGELOG.md` 0.6.0 y etiqueta `v0.6.0` | HU-31, HU-47 |
| 2–4 | **Administrador** (`admin@rutaec.test`) | Crear una cooperativa (un nombre repetido da un mensaje claro), fijar el cupo de rutas destacadas, crear un oficinista y abrir `#/coop` para mostrar que no entra | HU-34, HU-35, HU-40, HU-48 |
| 4–7 | **Cooperativa** (`gerente.andina@rutaec.test`) | Flota → bus 50: asientos 3 al 40, baño, VIP y preferenciales; subir 3 fotos. Perfil: el nombre y el RUC no se editan, sí el color secundario y el logo. Frecuencias: la de las 15:30 con resolución ANT y la parada de Ambato solo X J V. Rutas destacadas: marcar 2 y ver el error en la tercera | HU-37, HU-38, HU-39, HU-40, HU-49 |
| 7–9 | **Cliente** (`abuela@rutaec.test`) | Portada con rutas destacadas. Buscar Quito → Riobamba un miércoles, «Mostrar más del bus» (fotos y baño). Comprar con fecha de nacimiento 1955: el descuento sale solo | HU-38, HU-41, HU-49 |
| 9–11 | **Oficinista** (`oficina.andina@rutaec.test`) | Ventanilla global: filtrar por cooperativa, vender un boleto de Costa Azul y uno de Andina, aprobar un comprobante comparando con la cuenta de la cooperativa dueña, imprimir el PDF con el logo | HU-48, HU-50 |
| 11–13 | **Bus** (`chofer1.andina@rutaec.test`, en el celular) | Iniciar el viaje, escanear el QR (y repetirlo para ver «Ya abordado»), vender en ruta desde la parada actual y ver «Subió en» en el manifiesto | HU-42 |
| 13–15 | Cierre | `node --test tests/authz.test.js` (tabla de permisos por rol) y `npm test` en verde | HU-44, HU-45 |

## Si algo falla

- La base quedó desordenada: `npm run db:restore <archivo>` con el respaldo del paso 3, o `npm run db:defensa`.
- Sin internet: usa `localhost` en el computador y muestra el celular con capturas o el video de respaldo.
- El escáner no abre la cámara: confirma que la dirección empiece con `https://` o `http://localhost`. También sirve el código corto de 10 caracteres.
