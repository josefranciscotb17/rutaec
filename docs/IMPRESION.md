# Impresión de boletos y documentos

RutaEC no necesita *drivers* especiales: genera documentos que se imprimen con la impresora que tenga instalada la ventanilla (láser o inyección), usando el visor de PDF o el diálogo de impresión del navegador.

> **v0.6.0 (HU-50):** se retiró la impresión térmica de 58/80 mm porque no está en el enunciado. La ventanilla imprime el mismo boleto PDF A5 con QR que descarga el cliente.

| Documento | Formato | Cómo se obtiene | Registro |
|---|---|---|---|
| Boleto (ventanilla) | PDF **A5** con QR, logo y colores de la cooperativa | Tras vender se abre solo; también en Órdenes → Ver → 🖨️ (`GET /api/tickets/:id/print`, `GET /api/orders/:id/print`) | Cada impresión crea un `print_jobs` (copia n.º, usuario, motivo) |
| Boleto (cliente) | PDF **A5** con QR | Mis boletos → PDF (`GET /api/tickets/:id/pdf`) | — |
| Manifiesto de pasajeros | A4 | Salidas y manifiestos / consola del chofer | — |
| Cierre de caja | A4 | Caja → Imprimir | — |
| Hoja de ruta | A4 | Hojas de ruta → Imprimir | — |
