# Registro de cambios

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y versionado semántico.

## [Sin publicar]

## [0.6.0] - 2026-11-30 — Segunda presentación (control de cambios)

### Añadido
- **Gobernanza y control de cambios (HU-31, HU-32):** `GOVERNANCE.md` con el comité de cambios, tipos ITIL (estándar, normal y emergencia) y proceso; plantilla de solicitud de cambio en issues de GitHub; etiquetas ITIL automáticas por rama; guía de estilo y flujo Git.
- **Migraciones de base de datos (HU-33):** `server/migrations/NNN_*.sql` con `schema_version`, respaldo automático previo y comandos `db:migrate`, `db:backup` y `db:restore`.
- **Ventanilla global (HU-48):** el oficinista vende y valida pagos de todas las cooperativas, filtra por cooperativa y ve las cuentas bancarias de la cooperativa dueña del viaje; lo crea el Administrador.
- **Asientos (HU-37, HU-38):** plantilla por total de asientos con numeración desde el 3 (1 y 2 son de la tripulación), baño, tipos Normal/VIP/Discapacidad/Bloqueado y editor por clics con afinidad VIP.
- **Fotos y marca (HU-38, HU-49):** galería de hasta 6 fotos por bus en «Mostrar más»; color secundario y redes de la cooperativa; logo visible en búsqueda, compra, boletos y PDF.
- **Frecuencias (HU-39):** cada frecuencia pertenece a un grupo de buses, la resolución ANT es obligatoria, las paradas intermedias pueden operar solo ciertos días y una frecuencia directa no admite paradas.
- **Rutas destacadas (HU-40):** el Administrador fija el cupo y la cooperativa elige sus rutas; se muestran en la portada.
- **Descuentos de ley en el servidor (HU-41):** la categoría se calcula con la fecha de nacimiento y el carné CONADIS; cotización `POST /api/quote` con la fórmula única.
- **Parada real de abordaje (HU-42):** la venta en ruta usa la parada actual y el manifiesto muestra «Subió en».
- **Matriz de autorización (HU-44)** y **escenario de defensa** `npm run db:defensa` (HU-46).
- **Ajustes de las pruebas de aceptación (HU-51):** los buses se eligen desde el grupo; logo de la cooperativa en su perfil y en el panel; selector de pasajeros en los resultados (también al entrar por una ruta destacada); cooperativa de prueba Ruta Nacional para que cualquier origen y destino tenga viaje.
- **Compra de espacios destacados (HU-51):** el Administrador registra cada compra (espacios, valor y vigencia) y el cupo sale de las compras vigentes; la cooperativa elige sus rutas con una estrella.
- **Validaciones de datos (HU-51):** celulares de 10 dígitos (09…), nombres, correos, cédula, RUC, cuentas bancarias, licencia, año del bus y enlaces de redes, en el servidor y en los formularios.
- **Despliegue con Docker (HU-51):** guía `docs/DESPLIEGUE.md` para el computador y la nube.

### Cambiado
- **Roles oficiales (HU-36):** de 7 a 5 roles (Administrador, Cooperativa, Oficinista, Bus con posición chofer/ayudante, Cliente); la base lo garantiza con CHECK.
- La razón social y el RUC de una cooperativa solo los cambia el Administrador (HU-49).
- Formatos de la guía de estilo: dinero «$ 6,50» y fechas dd/mm/aaaa (HU-43).
- Bus es un solo rol: chofer y acompañante inician, finalizan, escanean y venden por igual (HU-51).

### Retirado (fuera del enunciado, HU-50)
- Pago con tarjeta, temporadas y recargos, calificación de viajes e impresión térmica 58/80 mm (la ventanilla imprime el boleto PDF A5). No se borraron tablas ni datos.
- Portada sin «Rutas populares» ni lista de cooperativas; resultados sin filtros de chasis y carrocería; ingreso sin la barra de cuentas de demostración; sin la cuenta `oficina2.*` (HU-51).

### Corregido
- Cooperativas, Flota y Personal no mostraban el botón «Nuevo», y el Administrador no podía editar cooperativas desde la pantalla (HU-51).
- Un comprobante sin validar antes de la salida retenía los asientos; ya no se aprueban pagos ni se anulan boletos después de la salida, y la devolución en efectivo se descuenta de la caja (HU-51).
- Chofer y acompañante deben ser de la misma cooperativa y distintos; una frecuencia con boletos futuros no cambia sus paradas (HU-51).
- Una cédula no puede tener dos cuentas; comprar con una cédula ajena ya no cambia el nombre del pasajero; la venta en ruta aplica el descuento de ley (HU-51).
- La imagen de Docker no compilaba y el `docker-compose.yml` traía un secreto de sesiones conocido (HU-51).

### Seguridad
- La bitácora de auditoría guarda la fecha de nacimiento, el carné CONADIS y las contraseñas como «[protegido]» y la cédula enmascarada (HU-45).

## [0.5.3] - 2026-11-27 — Corrección de emergencia (hotfix HU-35)

### Corregido
- Los datos duplicados (RUC, nombre de cooperativa, placa, número de unidad) responden 409 con un mensaje claro en lugar de un error 500 (HU-35).
- El alta de cooperativas exige RUC válido, nombre único y color `#RRGGBB`; el alta de buses exige grupo, chasis, carrocería y año (HU-35).
- El Administrador vuelve a abrir sus pantallas: el hotfix HU-34 dejó `ADM = ['AUDITOR']` en `public/js/admin.js` y, sin el bypass, lo bloqueaba (seguimiento de HU-34, incluido en esta versión).

## [0.5.2] - 2026-11-26 — Corrección de emergencia (hotfix HU-34)

### Seguridad
- El Administrador (`SUPERADMIN`) ya no pasa por encima de los permisos: solo entra a `/admin/*` y no puede operar dentro de una cooperativa con `?coop_id=` (HU-34).
- Nota: el tag `v0.5.2` se creó sobre la fusión del PR #113; en ese commit `package.json` todavía decía 0.5.1.

## [0.5.1] - 2026-11-03 — Corrección (hotfix HU-30)

### Corregido
- La fecha de lanzamiento (`date-released`) de `CITATION.cff` ahora es la del release v0.5.0.
- La versión citada y la declarada en el proyecto pasan a 0.5.1.

## [0.5.0] - 2026-11-02 — Primera presentación

### Añadido
- **Repositorio y gobernanza (HU-1, HU-2, HU-3):** estructura Node.js, licencia MIT, `CITATION.cff`, guías de contribución, código de conducta, política de seguridad, plantillas de issues y PR, `CODEOWNERS` y documentación técnica.
- **Base de datos (HU-4, HU-6):** esquema SQLite por capas, servidor Express con cabeceras de seguridad y ajustes del sitio.
- **Autenticación (HU-9):** JWT, siete roles, registro e inicio de sesión.
- **Interfaz base (HU-5, HU-7):** página responsiva e instalable (PWA), núcleo del front-end y menú por rol.
- **Cooperativa (HU-8, HU-11, HU-16, HU-21, HU-25):** perfil, personal, plantillas de asientos, buses, frecuencias con paradas y tarifas, hojas de ruta con rotación y días de parada, viajes, reportes y panel web.
- **Motor de negocio (HU-12, HU-13):** inventario de asientos por tramo, descuentos por categoría, reservas con temporizador, boletos con QR firmado y PDF.
- **Búsqueda y compra (HU-14, HU-17, HU-22, HU-26):** catálogo público, búsqueda con filtros, mapa de asientos, pago por transferencia con comprobante, notificaciones, boletos con QR e historial de compras.
- **Ventanilla del oficinista (HU-20, HU-24):** venta presencial, validación de pagos, órdenes y caja.
- **Aplicación del chofer (HU-15, HU-19):** escáner de QR con cola sin conexión, manifiesto, ventas en ruta e incidencias.
- **Administración global (HU-10, HU-28):** ajustes del sitio, cooperativas, usuarios y auditoría.
- **Calidad (HU-18, HU-23, HU-27):** datos de demostración, pruebas unitarias y de integración, integración continua en Node 22 y 24, CodeQL y Dependabot.


### Pendiente para la segunda etapa
Gestión del control de cambios con Jira (solicitudes de cambio, comité y trazabilidad) y los cambios que de ella resulten.

[Sin publicar]: https://github.com/josefranciscotb17/rutaec/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/josefranciscotb17/rutaec/compare/v0.5.3...v0.6.0
[0.5.3]: https://github.com/josefranciscotb17/rutaec/compare/v0.5.2...v0.5.3
[0.5.2]: https://github.com/josefranciscotb17/rutaec/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/josefranciscotb17/rutaec/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/josefranciscotb17/rutaec/releases/tag/v0.5.0
