# Documentos legales (Términos y condiciones · Aviso de privacidad)

Android y Pawly Web leen ambos documentos desde MongoDB, colección `documentos_legales`, mediante la consulta pública `documentoLegal`. No hay copias en los clientes: editar el registro en MongoDB cambia lo que se muestra la próxima vez que se abre el documento.

## Registro

| Campo | Tipo | Notas |
| --- | --- | --- |
| `tipo` | `TERMINOS_CONDICIONES` · `AVISO_PRIVACIDAD` | |
| `titulo` | String | |
| `contenido` | String | Párrafos separados por una línea en blanco (`\n\n`). Un salto simple se respeta dentro del párrafo. |
| `version` | Entero ≥ 1 | Índice único `{ tipo: 1, version: 1 }`. |
| `fechaActualizacion` | Date | Se muestra en los clientes. |

## Consulta

```graphql
query DocumentoLegal($tipo: TipoDocumentoLegal!) {
  documentoLegal(tipo: $tipo) { tipo titulo contenido version fechaActualizacion }
}
```

No requiere `Authorization`. Devuelve la versión más alta del tipo pedido. `data.documentoLegal = null` significa «todavía no publicado»; un fallo de red o de MongoDB llega como error y los clientes ofrecen reintentar.

## Carga inicial

`src/index.js` llama a `cargarDocumentosLegalesAlIniciar()` justo después de conectar MongoDB. Usa `upsert` con `$setOnInsert` por `tipo` + `version`, así que:

- La primera vez crea los dos registros con el `MONGO_URI` configurado (también en Render).
- Los reinicios no duplican registros ni sobrescriben el contenido o la fecha de uno existente.
- Si la carga falla, la API sigue arrancando y lo registra en el log.

Textos iniciales: `src/data/documentos-legales/terminos-condiciones.v1.txt` y `aviso-privacidad.v1.txt` (versión 1, 9 de diciembre de 2026). Se redactaron a partir de lo que hacen hoy la app, la web y la API. El responsable figura como Pawly y los textos no incluyen datos de contacto; si el equipo habilita un correo, conviene agregarlo en una versión nueva.

## Reemplazar los textos antes del despliegue

Si la versión 1 **todavía no se ha cargado** en la base de destino, edita los `.txt` (y, si cambian, el título o la fecha en `DOCUMENTOS_LEGALES_INICIALES` de `src/services/documentos-legales.js`).

Si la versión 1 **ya está en la base**, editar el `.txt` no tiene efecto. Publica una versión nueva:

1. Crea, por ejemplo, `aviso-privacidad.v2.txt`.
2. Agrega a `DOCUMENTOS_LEGALES_INICIALES` una entrada con el mismo `tipo`, `version: 2`, la nueva `fechaActualizacion` y `contenido: texto('aviso-privacidad.v2.txt')`. Conserva la entrada de la versión 1.
3. Despliega. Al arrancar se inserta la versión 2 y los clientes la muestran porque es la más alta.

## Verificación local

```bash
MONGO_URI=mongodb://127.0.0.1:27017/pawlydb npm run verify:legales
```

El script se niega a correr si `MONGO_URI` no es local. Ejecuta la carga dos veces y muestra que hay un registro por tipo y versión.
