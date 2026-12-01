# Modelo de amenazas y diseño de protección de datos

Estado: propuesta técnica, no implementación de cifrado. Aplicable a la rama de mantenimiento. No utilizar la versión alfa con expedientes reales de NNA o familias.

## Activos y límites

Documentos, notas, relaciones, snapshots, plantillas personalizadas, títulos, auditoría, exportaciones y metadatos pueden contener datos sensibles. También pueden persistir en páginas libres de SQLite, archivos journal/WAL, temporales, copias de seguridad y archivos exportados. El modo navegador usa localStorage y se limita a pruebas sintéticas. No se presupone que FileVault o las restricciones del sistema estén activados.

| Amenaza | Control existente | Control pendiente |
| --- | --- | --- |
| Copia del archivo de base o robo del equipo | Almacenamiento local | Cifrado integral de base, gestión de claves y protección de respaldos |
| Webview comprometida | Sin capacidad SQL directa; CSP; comandos específicos | Validación de cada comando IPC, pruebas negativas y reducción adicional de privilegios |
| Importación malformada | Validación y límites de extracción | Fuzzing, validación integral ZIP y revisión de renderizadores |
| Escritura interrumpida | Transacciones y temporales exclusivos | Pruebas de fallos de proceso, disco lleno, recuperación y concurrencia entre procesos |
| Exportación accidental | Diálogo nativo | Advertencia explícita, exportación cifrada opcional y política de destinatarios |
| Pérdida de la clave | No hay cifrado activo | Recuperación explícita, prueba de restauración y gestión del ciclo de vida |
| Usuario autorizado malicioso o malware activo | No se promete protección | Bloqueo de sesión, minimización de datos, seguridad del dispositivo; cifrado en reposo no resuelve este escenario |

## Decisión propuesta, pendiente de prueba de concepto

Evaluar SQLCipher como primera alternativa para proteger todas las tablas de SQLite y sus metadatos, en lugar de cifrar selectivamente campos JSON dejando proyecciones y títulos legibles. Mantener consultas parametrizadas y un backend exclusivo en Rust. El árbol de dependencias actual contiene libsqlite3-sys con opciones SQLCipher, pero eso no demuestra compatibilidad de compilación, enlace ni migración. El plugin SQL actual precarga la base; cualquier versión cifrada debe evitar abrirla antes de aplicar la clave a todas las conexiones.

Preferir Keychain en macOS para proteger una clave aleatoria de base, no guardarla en código, configuración, argumentos de terminal, logs o junto a la base. Diseñar recuperación voluntaria independiente de la máquina y evaluar alternativas mantenidas en otras plataformas. No introducir contraseñas predeterminadas ni criptografía propia. Los documentos portables requieren un formato cifrado versionado independiente, con AEAD y KDF mantenidas; mantener lectura explícita del formato sin cifrar solo según política acordada.

Fuentes primarias:
- https://github.com/sqlcipher/sqlcipher
- https://developer.apple.com/documentation/Security/storing-keys-in-the-keychain

## Migración propuesta

1. Probar el motor cifrado en un proyecto o rama experimental aislada con fixtures sintéticos.
2. Verificar versión de motor y estado de cifrado en todas las conexiones; rechazar clave ausente o incorrecta.
3. Crear copia consistente mediante API de respaldo SQLite o mecanismo equivalente, incluyendo estado WAL; verificar integridad y recuentos. No copiar únicamente el archivo principal mientras está abierto.
4. Migrar a un archivo nuevo, nunca sobrescribir la base original en sitio. Validar filas, relaciones, snapshots, auditoría y exportaciones mediante comparación semántica.
5. Probar recuperación con clave correcta, clave incorrecta, interrupción y restauración independiente.
6. Solo después de autorización y verificación, efectuar cambio controlado del archivo activo. Conservar el original bajo protección adecuada durante la ventana de reversión. No prometer borrado seguro de bloques APFS ni de copias Time Machine.
7. Documentar consecuencias de perder la clave y no activar migración automática en una versión alfa.

## Puerta de liberación

Pruebas negativas IPC, ausencia de datos legibles en archivos cifrados de prueba, recuperación reproducible, migración no destructiva, compatibilidad de exportación, revisión independiente de seguridad, pruebas GUI y notarización cuando corresponda. La protección criptográfica no acredita por sí sola cumplimiento normativo ni autorización de uso institucional.
