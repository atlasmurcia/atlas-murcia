# Evolución de fisioterapia al completar sesión

La función `atlas_complete_appointment_reviewed` se actualizó el 11 de diciembre de 2026 para guardar en la historia clínica únicamente la evolución que el profesional escribió para esa sesión.

- Una sesión marcada como realizada sin texto clínico no crea una anotación automática.
- Si se escribe evolución, se guarda una sola anotación con el tipo `Evolución fisioterapia`.
- La cita sigue guardándose como realizada y conservando los datos de asistencia.
- No se reescriben ni eliminan las anotaciones históricas que ya existían.

La migración se aplicó en el proyecto de producción de ATLAS Murcia. Este archivo conserva el SQL aplicado junto al código fuente.
