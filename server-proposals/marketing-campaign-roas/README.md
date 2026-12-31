# Retorno de campañas y facturación

`report.sql` documenta la función de servidor `atlas_marketing_campaign_roas`. La migración lista para revisión está en `supabase/migrations/20261228170000_atlas_marketing_campaign_roas_attribution.sql`. Ninguna de las dos se ha aplicado a producción; la migración no modifica facturas ni pagos.

## Criterio de facturación

- Solo se consideran facturas vinculadas a pagos de pacientes posteriores a su primer lead de Meta.
- Se suman documentos `issued` y originales con estado `rectified`. Las rectificativas R1 se restan por su importe absoluto, conforme a `atlas_rectify_sales_invoice`.
- Se informa como `invoiced_amount`, separado del importe de presupuestos aceptados y de los cobros netos.
- Las facturas de pacientes sin campaña única confirmada se muestran en `pending.invoiced_unassigned`.

La atribución toma primero un ID de campaña verificado del lead y usa `whatsapp_ad_attribution` como respaldo cuando el lead tiene una sola campaña registrada. Si hay varias campañas en WhatsApp o hay contradicción con el ID del lead, el paciente queda pendiente. Los IDs de campaña de los registros actuales de WhatsApp coinciden con la tabla de gasto de Meta.

Cuando el paciente tiene campañas distintas, la propuesta puede resolverlo por una cita completada, un presupuesto aceptado o un pago posterior vinculado al lead. Si los vínculos directos apuntan a campañas distintas, la facturación y el cobro permanecen pendientes. En Murcia se leen las referencias conservadas en `metadata`; los registros consultados no contenían enlaces directos en esos campos, así que las conversiones antiguas seguirán dependiendo de la atribución única por paciente/contacto.

## Comprobación sintética y publicación

- La función se ejecutó dentro de una transacción en `ATLAS Alicante - Pruebas Sintéticas`, usando pacientes, leads, citas, presupuestos, pagos y facturas inventados. Se comprobaron el vínculo directo, WhatsApp con campaña única, conflicto de campañas y facturación neta (350 € de factura menos 50 € de rectificativa = 300 €).
- Las tablas de gasto y atribución necesarias se crearon temporalmente dentro de esa transacción. Después se revirtió todo y se verificó que no quedaran la función, tablas, datos ni cambios de esquema.
- Esta prueba valida la lógica con el esquema sintético disponible; no sustituye la revisión contra el esquema real de Murcia.
- Antes de mostrar la columna en ATLAS, revisar la migración contra el esquema real del proyecto de Murcia y desplegarla con el flujo de cambios aprobado.
