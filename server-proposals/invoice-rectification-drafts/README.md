# Borrador no fiscal de rectificativa

Se instala después de la rectificación v2 y de adaptar/validar sus emisores fiscales y PDF. La fecha futura puede elegirse y guardarse como borrador compartido únicamente con miembros que tengan permisos de pagos del centro. El borrador no emite ni envía documentos, no modifica la factura original ni reserva numeración fiscal, y no permite emisión automática.

En el día elegido (hora peninsular) se reabre la factura, se revisa el saldo pendiente y se confirma manualmente la emisión. Si la fecha pasa sin emisión se elige otra y se guarda de nuevo. Si otro abono modifica el saldo, se debe revisar y guardar la versión actualizada antes de emitir. Cada guardado cambia la referencia no fiscal del borrador; dos pestañas no pueden emitir versiones diferentes con el mismo identificador. Emitir y retirar el borrador es una sola transacción, y el mismo reintento devuelve el mismo documento. Borrar un borrador no toca la factura.

En el navegador local, todas las respuestas del servidor se simulan y las conexiones externas se bloquean. En la prueba PostgreSQL aislada, la cola es un registro ficticio local; comprueba que cambiar o borrar un borrador no mueve ninguna serie fiscal ni crea ninguna notificación. Esta migración no está aplicada a producción.

## Revisión y publicación coordinadas

Candidato para revisión técnica y fiscal; no desplegar hasta la aprobación coordinada. Revisar la compatibilidad de las funciones privadas de envío VeriFactu y correo PDF con R1/R5 (no están incluidas en este repositorio público), validar un entorno sintético sin transporte ni colas reales, aplicar v2, luego borradores, y publicar la interfaz solo después. En producción, comprobar que el formulario aparece y se puede cancelar sin hacer clic en emitir; ninguna factura, numeración ni correo reales deben usarse como prueba. Para detener la emisión, revertir la interfaz o bloquear la entrada de forma coordinada, no borrar registros ni restaurar el índice único histórico después de haber emitido varios abonos.
