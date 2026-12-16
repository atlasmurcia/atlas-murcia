# Adjuntos en tareas internas

Esta migración habilita archivos privados vinculados a las tareas del equipo en Fisio, Recepción y Auxiliar.

- Crea un bucket privado con límite de 20 MB por archivo y tipos habituales de oficina, texto e imagen.
- Guarda nombre, tamaño, tipo, tarea, clínica y usuario que lo subió en una tabla con permisos por clínica.
- Los enlaces de lectura son temporales; no se publican archivos ni se guardan en los dispositivos.
- La agenda muestra en cada tarea la zona para arrastrar archivos y el selector para buscarlos en una carpeta.
- El soporte aparece en las tareas compartidas de las tres áreas.

## Despliegue

Aplicar primero `migration.sql` al proyecto Supabase de Murcia y después integrar el cambio de ATLAS. Sin la migración, la interfaz no puede guardar archivos. La migración no modifica tareas ni otros datos existentes.

## Comprobación manual

En una tarea de cada área, subir un PDF y una imagen con el selector y arrastrar un documento. Confirmar que se ven los archivos en otra sesión autorizada de la misma clínica y que no se muestra el enlace sin iniciar sesión.
