# Base de datos

Archivo: `server/schema.sql` (SQLite, `PRAGMA foreign_keys = ON`, modo WAL). 32 tablas. Dinero en centavos; fechas locales de Ecuador como texto.

## Diagrama (núcleo)

```mermaid
erDiagram
  provinces ||--o{ cities : tiene
  cities ||--o{ terminals : tiene
  cooperatives ||--o{ offices : tiene
  cooperatives ||--o{ bank_accounts : tiene
  cooperatives ||--o{ users : emplea
  cooperatives ||--o{ buses : posee
  cooperatives ||--o{ frequencies : opera
  buses ||--o{ bus_seats : tiene
  seat_types ||--o{ bus_seats : clasifica
  frequencies ||--o{ frequency_stops : "paradas ordenadas"
  frequencies ||--o{ fares : "tarifa por tramo"
  frequencies ||--o{ trips : programa
  buses ||--o{ trips : asignado
  route_sheets ||--o{ route_sheet_entries : contiene
  trips ||--o{ orders : recibe
  orders ||--o{ tickets : emite
  orders ||--o{ payments : "pagos / comprobantes"
  bus_seats ||--o{ tickets : ocupa
  passengers ||--o{ tickets : viaja
  tickets ||--o{ scan_events : "escaneos"
  users ||--o{ cash_sessions : abre
  orders }o--|| cash_sessions : "cobrado en"
```

## Tablas por dominio

| Dominio | Tablas |
|---|---|
| Configuración | `settings` (clave/valor JSON: marca, reglas, textos legales) |
| Geografía | `provinces`, `cities`, `terminals` |
| Organización | `cooperatives`, `offices`, `bank_accounts`, `users` (5 roles: SUPERADMIN, COOP_ADMIN, OFFICE, BUS, CLIENT; `crew_position` se conserva por el esquema, pero Bus es un solo rol desde HU-51) |
| Flota | `bus_groups`, `buses` (`has_bathroom`), `seat_types`, `seat_templates` (`has_bathroom`, `locked`), `bus_seats` (`kind`), `bus_photos` |
| Operación | `frequencies`, `frequency_stops`, `fares`, `season_rules`, `route_sheets`, `route_sheet_entries`, `trips` |
| Ventas | `passengers`, `orders`, `tickets`, `payments`, `cash_sessions`, `print_jobs` |
| Control | `scan_events`, `incidents`, `ratings` |
| Transversal | `notifications`, `email_log`, `audit_logs` |

## Restricciones importantes

- `tickets`: el solape de tramos por asiento se valida en la transacción de `createOrder` (no se puede expresar con un `UNIQUE` simple); `public_id` y `short_code` son únicos.
- `orders.status`, `payments.status`, `tickets.status`, `trips.status`, `users.role`, `buses.status` usan `CHECK` con valores válidos.
- `frequencies` único por `(coop, origen, destino, hora)`; `trips` único por `(frecuencia, fecha, hora)`.
- `frequencies.group_id` y `resolution_number` son obligatorios (migración 005): una frecuencia pertenece a un solo grupo y la hoja de ruta del grupo solo usa sus frecuencias.
- `frequency_stops.days` (7 caracteres 0/1, de lunes a domingo) indica qué días se detiene el bus en una parada intermedia; origen y destino operan siempre.
- `fares(frequency_id, from_ord, to_ord)` es la matriz de tarifas por par de paradas.
- `bus_seats.kind` (migración 004): `NORMAL`, `VIP`, `DISCAPACIDAD`, `TRIPULACION` o `BLOQUEADO`; los dos últimos tienen `sellable = 0`. Los asientos 1 y 2 son del chofer y el copiloto: la numeración de pasajeros empieza en 3. Con `has_bathroom` el generador quita los 2 últimos asientos del piso 1.
- Con boletos vigentes en un bus se puede cambiar el `kind` de sus asientos, pero no agregar ni quitar asientos (no se renumera un boleto ya impreso).
- `featured_routes` y `cooperatives.featured_limit` (migración 006): la cooperativa destaca frecuencias dentro del cupo que fija el Administrador; un disparador impide superar el cupo.
- `featured_purchases` (migración 010, HU-51): compras de espacios para rutas destacadas (espacios, valor, vigencia). El cupo `featured_limit` es la suma de los espacios de las compras vigentes; al vencer una compra se quitan las destacadas que sobran.
- `cash_refunds` y `tickets.voided_at` (migración 009, HU-51): devoluciones en efectivo al anular boletos, descontadas del efectivo esperado de la caja.
- `tickets.boarding_ord` y `scan_events.stop_ord` (migración 008): parada real donde subió el pasajero en una venta en ruta y parada donde se escaneó el boleto.
- `bus_photos`: galería de hasta 6 fotos por bus; `buses.photo` se conserva como portada.
- Todo bus pertenece a un grupo de su misma cooperativa (disparadores `buses_group_ins` y `buses_group_upd`).
- `payments`: detección de duplicados por `proof_hash` y por `(banco, referencia, monto)` en la lógica de subida.

## Precio de un boleto (fórmula única, HU-41)

`server/lib/core.js` (`priceTicket`) es la única fuente de precio; la ventanilla pide la cotización a `POST /api/quote`:

```
total = round(T_ANT × f / 100 × (100 + s) / 100) − descuento + tasa
```

- `T_ANT`: tarifa oficial del tramo (`fares.price_cents`; `fares.ant_reference` guarda la resolución tarifaria).
- `f`: `seat_types.factor_pct` (Normal 100, VIP 130). `s`: ajuste de temporada; las temporadas se retiraron en la v0.6.0 (HU-50), así que vale 0.
- `descuento`: 50 % para menores de 18, tercera edad (65 años o más el día del viaje) y discapacidad (carné CONADIS de 10 dígitos con declaración). Si aplican varias, gana la mayor; no se suman. **El descuento no se aplica sobre la tasa de terminal.**
- La categoría la calcula el servidor con `resolveCategory` a partir de la fecha de nacimiento y el carné; el cliente ya no la elige.

Ejemplo: tarifa $10,00 en asiento VIP para tercera edad = $10,00 × 1,30 × 0,50 = **$6,50** + tasa de terminal.

## Datos de demostración

`server/seed.js` (determinista: PRNG con semilla fija) crea geografía de 12 provincias y 14 ciudades con sus terminales, 4 cooperativas ficticias (una de ellas, Ruta Nacional, con dos recorridos de ida y vuelta por las 14 ciudades para que toda pareja origen–destino tenga viaje), buses con asientos (1 y 2 pisos, VIP), frecuencias con paradas y tarifas, hoja de ruta de 29 días (hoy −14 a hoy +14) con rotación y viajes, ventas históricas repartidas en el tiempo y casos específicos de prueba. **Las fechas se calculan respecto al día en que se ejecuta**, por eso el `.zip` no incluye la base: se genera al primer arranque (`npm run db:reset` la regenera).

## Migración a PostgreSQL (recomendada para producción)

1. Cambiar `node:sqlite` por `pg` (o Knex/Prisma) manteniendo `db.prepare().get/all/run` detrás de una pequeña capa.
2. Tipos: `INTEGER PRIMARY KEY` → `BIGSERIAL`; fechas de texto → `timestamp` (o conservar texto); `CHECK` se mantienen.
3. Transacciones: `createOrder`/`issueTickets` pasan a `BEGIN … COMMIT` con `SELECT … FOR UPDATE` sobre el viaje para serializar ventas.
4. Añadir `EXCLUDE USING gist` (extensión `btree_gist`) para impedir solapes de tramo por asiento a nivel de BD.

## Migraciones (desde v0.6.0)

`server/schema.sql` es el **esquema base v0.5.1** y no se edita para cambiar tablas. Cada cambio de esquema es un archivo `server/migrations/NNN_descripcion.sql` que `server/migrate.js` aplica una sola vez al arrancar (lo anota en la tabla `schema_version`).

| Comando | Qué hace |
|---|---|
| `npm run db:migrate` | Aplica las migraciones pendientes sin levantar el servidor |
| `npm run db:backup` | Copia la base a `data/backups/rutaec-AAAAMMDD-HHMM-manual.db` |
| `npm run db:restore -- <archivo>` | Con el servidor detenido, reemplaza la base por un respaldo |
| `npm run db:reset` | Borra los datos y recarga la demostración (conserva `schema_version`) |

Reglas:
1. Antes de migrar una base con datos se crea un respaldo automático en `data/backups/`.
2. Cada migración corre en una transacción; si falla o deja llaves foráneas rotas (`PRAGMA foreign_key_check`), se revierte completa y el servidor no arranca.
3. Para cambiar un `CHECK` o un `NOT NULL`, SQLite exige reconstruir la tabla: `CREATE TABLE x_new` → `INSERT INTO x_new SELECT …` → `DROP TABLE x` → `ALTER TABLE x_new RENAME TO x` → recrear índices.
4. Una migración ya fusionada en `develop` no se edita nunca: si hay un error, se corrige con una migración nueva.
5. Migraciones de la v0.6.0 (en este orden, cada una con su historia):

| Archivo | Cambio | HU |
|---|---|---|
| `001_schema_version.sql` | Control de versiones del esquema | HU-33 |
| `002_roles.sql` | 5 roles, `crew_position`, CHECK de cooperativa (reconstruye `users`) | HU-36 |
| `003_ventanilla_global.sql` | Oficinistas sin cooperativa y disparadores | HU-48 |
| `004_asientos_fotos.sql` | `bus_seats.kind`, baño, `bus_photos`, color secundario y redes, grupo obligatorio | HU-37, HU-38 |
| `005_frecuencias.sql` | Grupo y resolución ANT obligatorios (reconstruye `frequencies`), días por parada | HU-39 |
| `006_destacadas.sql` | `featured_limit`, `featured_routes` y disparadores | HU-40 |
| `007_pasajeros_descuentos.sql` | `birth_date`, `conadis_number`, `fares.ant_reference` | HU-41 |
| `008_abordaje_en_ruta.sql` | `tickets.boarding_ord`, `scan_events.stop_ord` | HU-42 |
| `009_devoluciones_caja.sql` | `cash_refunds` y `tickets.voided_at`: devoluciones en efectivo al anular | HU-51 |
| `010_compras_destacadas.sql` | `featured_purchases`: compras de espacios para rutas destacadas | HU-51 |
