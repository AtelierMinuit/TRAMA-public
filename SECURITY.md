# Seguridad

## Medidas implementadas

- CSP explícita sin `connect-src` remoto.
- Capabilities Tauri para core y mensajes Dialog; no se asignan capacidades SQL a la webview. El backend conserva SQLx y el plugin SQL internamente. No se habilita shell ni filesystem plugin global. Los comandos específicos del backend todavía deben someterse a pruebas de autorización IPC y revisión de sus entradas.
- La ruta de lectura/escritura se selecciona en Rust mediante diálogo del sistema; no es un parámetro de la webview. Límite de importación 20 MiB y exportación general 50 MiB. Se rechazan enlaces simbólicos directos y archivos no regulares.
- Escritura mediante temporal exclusivo, permisos 0600 en Unix, sincronización del contenido y rename; no sustituye una auditoría completa de carreras de rutas, durabilidad ante apagado ni permisos de directorios.
- Validación del contenedor `.trama`, límite comprimido de 20 MiB, límite descomprimido de 50 MiB y rechazo de rutas absolutas, separadores Windows y `..`; límites de entradas y validación estructural en importación. La validación integral de ZIP y fuzzing siguen pendientes.
- SQL con migración versionada y consultas parametrizadas.
- Fixtures ficticios reproducibles.
- Auditoría de licencias antes de release.

## Límite crítico

No está implementado el cifrado interno de contenido sensible ni una clave maestra almacenada en Stronghold. Stronghold no se añadió para evitar simular una garantía incompleta. Hasta implementar y probar criptografía autenticada con una biblioteca Rust mantenida, TRAMA 0.1 debe considerarse una herramienta para datos de prueba o entornos ya protegidos por políticas del dispositivo.

## Revisión antes de un release sensible

1. Diseñar el flujo de clave y recuperación sin almacenar la clave junto al ciphertext.
2. Usar una biblioteca Rust mantenida para AEAD, con nonce único y verificación de autenticidad.
3. Integrar la clave maestra con el mecanismo seguro del sistema/Stronghold.
4. Probar migración, bloqueo, recuperación, corrupción y borrado de claves.
5. Auditar capabilities, permisos, exportación y logs para no filtrar contenido.

No se debe desactivar Gatekeeper, SIP, FileVault, CSP ni el firewall para ejecutar TRAMA.

El diseño propuesto para cifrado y recuperación se encuentra en [THREAT-MODEL.md](THREAT-MODEL.md). No se ha habilitado cifrado ni migración de datos reales.
