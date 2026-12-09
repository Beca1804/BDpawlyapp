# Carga del catálogo de razas en MongoDB Atlas

El catálogo de 50 razas procede de `app/src/main/assets/razas_pawly.json` de PawlyApp, revisión `ca81522`. La carga conserva los nombres, esperanza de vida, origen, temperamento, energía y descripción. El esquema admite un solo tamaño por raza, por lo que Poodle y Xoloitzcuintle usan `MEDIANO` para representar el tamaño variable. Para 17 coincidencias se conservan los identificadores de MongoDB del catálogo anterior de Pawly Web cuando falta el registro en Atlas.

## Verificar el destino y simular

Usa `MONGO_URI` del servicio **API BDpawlyapp → Environment** en Render. Trabaja desde un entorno con conexión autorizada a Atlas. Si el servicio ofrece una consola con sus variables de entorno, puedes usarla directamente. Si usas un archivo local, guárdalo fuera del repositorio y limítalo a este procedimiento.

Confirma en Atlas el host del clúster y el nombre de la base usada por la API. La base debe figurar explícitamente al final de la ruta de `MONGO_URI`. Configura estos dos valores de confirmación para la ejecución:

- `PAWLY_CATALOG_EXPECTED_HOST` con el host del URI Atlas, sin protocolo ni credenciales.
- `PAWLY_CATALOG_EXPECTED_DB` con el nombre exacto de la base.

```sh
node scripts/cargar-razas.js
```

Si las variables están en un archivo local protegido, añade `--env-file=/ruta/protegida.env` antes del nombre del script. La simulación comprueba la conexión y muestra la base seleccionada, el número de registros existentes, las razas que faltan, las referencias de mascotas a IDs sin registro y la huella del plan. Si otro registro usa un ID histórico previsto para una raza diferente, se detiene para revisión.

## Aplicar y comprobar

Una vez revisada la simulación, reutiliza las mismas variables y pasa la huella que mostró el script:

```sh
node scripts/cargar-razas.js --apply HUELLA_DE_LA_SIMULACION
```

La carga inserta únicamente las razas ausentes. Conserva los registros que coinciden por nombre, incluidas diferencias de mayúsculas y acentos, y sus IDs. También conserva los registros fuera del catálogo. Las referencias de mascotas que el catálogo no pueda restaurar quedan informadas para revisión.

Repite la simulación para confirmar que quedan cero inserciones. Después verifica `listarRazas { id nombre }` en GraphQL. Si Redis todavía tiene el catálogo anterior, espera `HISTORY_CACHE_TTL` segundos, 60 por defecto, y vuelve a consultar.
