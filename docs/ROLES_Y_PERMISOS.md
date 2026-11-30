# Roles, permisos y cuentas de demostración

RutaEC tiene **cinco roles**, los del documento de diseño. El servidor valida el rol en **cada** petición (`requireRole`); el menú del navegador solo muestra lo que corresponde, pero esconder un botón nunca reemplaza la validación del servidor.

| Rol | Código | Cuenta de demostración | Qué puede hacer |
|---|---|---|---|
| Cliente (Usuario final) | `CLIENT` | `cliente@rutaec.test` | Buscar viajes, elegir asientos, comprar, subir el comprobante, ver sus boletos con QR e historial |
| Oficinista (ventanilla global) | `OFFICE` | `oficina.andina@rutaec.test` | Vender en ventanilla boletos de **todas las cooperativas**, validar comprobantes contra la cuenta de la cooperativa dueña del viaje, cobrar reservas, anular boletos (si tiene permiso). Lo crea el Administrador |
| Bus | `BUS` | `chofer1.andina@rutaec.test` | Ver sus viajes, iniciarlos y finalizarlos, escanear boletos, vender en ruta. Un viaje puede llevar dos personas del rol Bus (chofer y acompañante) con los mismos permisos |
| Cooperativa (Usuario de cooperativa) | `COOP_ADMIN` | `gerente.andina@rutaec.test` | Flota, asientos, frecuencias, hojas de ruta, viajes, personal y reportes **solo de su cooperativa** |
| Administrador | `SUPERADMIN` | `admin@rutaec.test` | Cooperativas, usuarios, ciudades y terminales, marca y reglas del sitio, auditoría. **No opera dentro de las cooperativas** |

La contraseña de todas las cuentas de demostración es `Demo1234!`.

La base de datos garantiza la coherencia (migración `002_roles.sql`):

- `role` solo admite los 5 valores. `crew_position` sigue en el esquema (obligatoria para `BUS` y prohibida para el resto), pero desde HU-51 hay un solo rol Bus: la aplicación la guarda siempre como `CHOFER` y no la usa.
- `COOP_ADMIN` y `BUS` deben tener cooperativa; `SUPERADMIN` y `CLIENT` no pueden tenerla.
- `OFFICE` no pertenece a ninguna cooperativa: lo garantizan los disparadores de la migración `003_ventanilla_global.sql`.

## Matriz de permisos

| Acción | Cliente | Oficinista | Bus | Cooperativa | Administrador |
|---|:-:|:-:|:-:|:-:|:-:|
| Buscar viajes y comprar | ✅ | ✅ | — | — | — |
| Ver solo sus propias órdenes y boletos | ✅ | — | — | — | — |
| Vender en ventanilla | — | ✅ (todas las cooperativas) | — | ✅ (su cooperativa) | — |
| Aprobar o rechazar comprobantes | — | ✅ (todas las cooperativas) | — | ✅ (su cooperativa) | — |
| Escanear boletos (abordaje) y vender en ruta | — | — | ✅ | — | — |
| Iniciar y finalizar viajes | — | — | Solo chofer | — | — |
| Administrar flota, frecuencias y hojas de ruta | — | — | — | ✅ (su cooperativa) | — |
| Editar color, logo, contacto y redes de la cooperativa | — | — | — | ✅ | ✅ |
| Cambiar la razón social o el RUC de una cooperativa | — | — | — | — | ✅ |
| Administrar cooperativas, usuarios (incluidos los oficinistas) y ajustes del sitio | — | — | — | — | ✅ |
| Consultar la bitácora de auditoría | — | — | — | Su cooperativa | ✅ |

## Reglas de seguridad relacionadas

- Una cooperativa **nunca** ve ni modifica los datos de otra (alcance por `coop_id`).
- Las contraseñas se guardan con *bcrypt*; la sesión usa JWT con caducidad.
- Los comprobantes de pago son archivos privados: solo los ve el dueño de la orden o el personal autorizado.
- Cada acción sensible (anular un boleto, cambiar un ajuste, restablecer una contraseña) queda en la bitácora de auditoría.
