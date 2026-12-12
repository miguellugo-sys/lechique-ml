This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Impresión operativa

Aplica `supabase/migrations/20261211200000_print_studio.sql` después de las
migraciones anteriores. Crea ocho maestras inicialmente vacías: Administración
debe capturar y revisar los textos oficiales antes de imprimirlos. Hostess,
gerencia/capitanía, sous chef y administración pueden imprimir maestras y
gestionar copias; únicamente administración puede editar o promover maestras.
Las políticas RLS hacen cumplir esta separación también fuera de la interfaz.
Al restaurar una copia se recuperan contenido y medidas de su maestra actual;
el resultado debe guardarse. La promoción crea una nueva maestra y no modifica
la original.

El diseño de comanda se guarda en `app_settings.ticket_layout_config`; si no
existe se usan los valores iniciales. El diseñador solo está disponible para
administración. Para opalina, mide el papel real y calibra los cuatro márgenes
y offsets. En el diálogo de impresión usa escala 100 % y márgenes ninguno;
confirma también el tamaño personalizado en el controlador de la impresora.
Las tiras gemelas requieren Carta de 216 × 279 mm e imprimen dos copias
orientadas para lectura, una junto a la otra. Verifica una prueba física antes
de usar papel con logotipos o sellos preimpresos.

## Notas de junta

Aplica la migración `supabase/migrations/20261206000000_monday_meeting_notes.sql`
antes de habilitar Notas Lunes. La tabla usa RLS para que cada gerente/capitán
o sous chef solo lea y modifique sus propias notas; administración puede leer
todas y registrar acuerdos. Realtime debe estar habilitado en el proyecto
Supabase. La fecha inicial corresponde al lunes actual o siguiente en
America/Cancun.

## Chef Firma

Antes de asignar el rol `chef_firma`, aplica la migración
`supabase/migrations/20261206010000_chef_firma_history.sql`. Esta habilita el
rol y el acceso de lectura a caja y cierres, y agrega ambas tablas a Realtime.
El cupo inicial es uno; Administración puede ajustarlo en Equipo & Accesos.
Para registrar y asignar Chef Firma con validación de cupos en la base de datos,
aplica también `supabase/migrations/20261207010000_profile_role_quotas.sql`.

## Modo Domingo

Cuando la fecha activa es domingo en Cancún, el equipo puede tirar el dado o
abrir el Studio y volver con el chip del encabezado. Chef Firma permanece en
su vista ejecutiva. Administración puede añadir ideas a `app_settings` con la
clave `sunday_off_duty`; las listas adicionales se guardan en `fortunes` y
`missions`. Se requiere la política de lectura y escritura administrativa de
`app_settings` incluida en el esquema base. Antes de desplegar el dado, aplica
`supabase/migrations/20261206050000_sunday_luck_draws.sql`: habilita Realtime
y asigna una sola idea por tirada mediante una transacción que evita duplicados
entre usuarios. Las ideas no se repiten entre domingos hasta agotar la ronda;
el historial se conserva al iniciar otra. Aplica también
`supabase/migrations/20261206060000_sunday_luck_once.sql` para limitar a cada
persona, incluida administración, a una tirada por domingo. Al regresar se
recupera su asignación; solo se puede tirar el domingo actual de Cancún.

## Seguimiento operativo

Aplica `supabase/migrations/20261207000000_operational_followups.sql` antes
de desplegar las mejoras de semáforos, entregas parciales y arrastre de Notas
Lunes. La migración agrega `PARCIAL` sin contarlo como faltante y habilita al
moderador admin a mover notas no tratadas del lunes seleccionado al siguiente,
conservando autoría y privacidad.

## Delegación de accesos

Antes de habilitar la matriz de permisos en Equipo & Accesos, aplica
`supabase/migrations/20261207020000_delegated_module_access.sql`. La migración
guarda los permisos por rol en `app_settings` y aplica RLS por módulo; los
permisos por persona solo pueden reducir los del rol. Chef Firma permanece
limitado a lectura histórica, administración conserva el control exclusivo de
Equipo & Accesos y Notas Lunes mantiene el aislamiento por autor.

## Sincronización de postres

Aplica `supabase/migrations/20261206020000_atomic_dessert_board.sql` antes de
desplegar la actualización del comandero de postres. La función guarda cada
mesa por separado y rechaza cambios simultáneos sobre una versión desactualizada.
En Postres, el nombre del mesero se guarda por mesa al salir del campo o pulsar
Enter. Las sugerencias provienen de los nombres presentes en las comandas y
tableros del día; el tablero se sincroniza con los demás dispositivos.
Las mesas muestran Cítricos Oxkutzcab, Marquesita + Trufa Negra, Buñuelo,
Plátano + cacao + tonka y Bombones & Ocultos; el pastel de celebración se
intercala solo si la mesa tiene una celebración. Se conservan los estados y
notas de los tiempos correspondientes, y se muestran los cambios de alergia
registrados. Al abrir Postres con permiso de edición, se limpian del tablero
los tiempos antiguos, Donita y los platos salados. Los clics se muestran de
inmediato y se guardan por mesa; ante un conflicto se vuelve a leer el tablero
y se reintenta el cambio sin sobrescribir los de otros dispositivos. Si falla
el guardado, se muestra un error. El acceso de solo lectura no permite editar.
Aplica también `supabase/migrations/20261207030000_dessert_timer_final_course.sql`
después de la migración de delegación de accesos: restaura las marcas de
postres y finaliza el cronómetro automáticamente solo al servir Bombones & Ocultos.
Aplica después `supabase/migrations/20261208000000_delegated_warehouse_and_dessert_cleanup.sql`:
limpia los tableros existentes, incluidos los datos antiguos anidados. El
cronómetro solo finaliza al marcar Bombones & Ocultos como listo.
Aplica `supabase/migrations/20261208010000_operational_table_timer.sql`
para permitir iniciar y controlar cronómetros también a meseros, con permiso
de edición en Postres o Comandas. El inicio se sincroniza entre dispositivos.
Después de todas las migraciones, aplica también el script idempotente
`supabase/auditoria-integridad-operativa.sql`: habilita pausar y reanudar sin
finalizar la mesa y permite a administración eliminar sus propias notas.
La finalización sigue reservada a Bombones & Ocultos.

Si falla la consulta de comandas se muestra el respaldo local con un aviso;
una consulta exitosa sin resultados no recupera comandas antiguas. Al importar
OpenTable se consulta el turno completo en Supabase antes de combinarlo, sin
incorporar automáticamente las comandas del respaldo local.
Al agregar, editar o eliminar una comanda se carga el día completo y, si el
turno ya existe, se reintenta el cambio ante conflictos de versión, incluso con
un turno filtrado.
Las importaciones de OpenTable y la sincronización de meseros también verifican
la versión del turno; si cambió durante el proceso, avisan y no sobrescriben
los cambios. En ese caso, vuelve a intentar la operación.

Para evitar dos turnos creados simultáneamente en una fecha, aplica también
`supabase/unicidad-turnos-operativos.sql` antes de desplegar esta versión.
El script se detiene sin modificar datos si existen fechas inconsistentes o
varias filas para el mismo día; esos casos deben revisarse y consolidarse
manualmente antes de reintentar. Hasta aplicar el script, la creación del
primer turno mostrará un error y no se guardará.

Para localizar los conflictos sin modificar datos:

```sql
select id, fecha, service_date from public.shift_comandas
where fecha is null or (service_date is not null and service_date <> fecha);

select fecha, count(*) from public.shift_comandas
group by fecha having count(*) > 1;
```

## Navegación adaptable

En móvil, el botón de menú abre un panel que se cierra al elegir una vista o
tocar fuera. En tabletas de 768 a 1180 px, la barra lateral inicia compacta;
en pantallas mayores inicia expandida. El control de la barra permite cambiar
su tamaño; en escritorio guarda la elección en `lechique_sidebar_collapsed`.
En tableta inicia compacta independientemente de la preferencia de escritorio.

## Asistente flotante

Arrastra el asa del asistente para colocarlo dentro de la pantalla; la posición
se guarda en el dispositivo. Puedes minimizarlo o esconderlo y volver a
abrirlo desde el botón Bot del Studio.

## Cronómetros y almacén

### Mejoras operativas y orden de despliegue

Después de todas las migraciones, `supabase/auditoria-integridad-operativa.sql`
y `supabase/unicidad-turnos-operativos.sql`, aplica
`supabase/mejoras-operativas.sql` en una ventana de mantenimiento y despliega
esta versión inmediatamente después. El script es transaccional y repetible;
el cliente anterior no puede seguir guardando postres ni creando pedidos durante
el intervalo entre la aplicación del SQL y el despliegue.

Administración configura la secuencia en **Comandas & Meseros**. Al seleccionar
un mesero se asignan las mesas posteriores sin asignación en orden de hora y
mesa; las asignaciones existentes se conservan. Si falta Mandarina en el menú
activo, se muestra un aviso y no se inventan tiempos. Los promedios por tramo
utilizan los segundos efectivos del cronómetro, sin contar pausas; los cierres
anteriores sin hitos no producen promedios inventados.

Los pedidos anteriores conservan su fecha de carga y permanecen activos con
fecha de surtido pendiente hasta que administración la confirme. Los nuevos
requieren ambas fechas. Después de la fecha de surtido en America/Cancun, RLS
restringe pedidos, insumos y fotos a administración. Las fotos de esta versión
se consultan mediante una ruta autenticada sin caché. Los enlaces firmados
emitidos por versiones anteriores antes del archivo siguen siendo válidos hasta
su vencimiento; la política de Supabase no revoca enlaces ya emitidos.

Para cobertura e importes, aplica después `supabase/pedidos-cobertura-importes.sql`
antes de desplegar esta versión. La cobertura cuenta desde la fecha de surtido,
incluyéndola, y por defecto dura dos días. El archivo sigue dependiendo de la
fecha de surtido, no del fin de cobertura. `archived_at` se materializa al
consultar Pedidos después del vencimiento y registra la medianoche siguiente
en America/Cancun; la restricción de acceso no depende de ese campo ni de un
trabajo programado.

Si una columna opcional no existe o PostgREST no la reconoce, Pedidos muestra
el mensaje original y carga las columnas disponibles; importes desconocidos
quedan pendientes. La fecha de surtido sigue siendo necesaria para filtrar
activos y archivados. Las escrituras no omiten columnas para aparentar éxito:
requieren las migraciones completas, incluidas sus funciones, triggers y RLS.

El importe solicitado es cantidad solicitada por precio unitario; el recibido
usa la cantidad solicitada para entregas completas, la cantidad recibida para
parciales y cero para insumos pendientes o sin existencia. Si faltan datos
para calcular un importe, se muestra **Pendiente**. Los precios de fotografías
y registros anteriores sin columna de precio quedan pendientes hasta capturarlos;
si ya se había agregado la columna con valor cero, verifica esos precios
históricos manualmente. Las notas parciales anteriores se conservan como notas,
sin convertirlas automáticamente en cantidades.

Para el lector SAP y el costo en Cierre, aplica después
`supabase/pedidos-sap-cierre.sql` antes de desplegar. Pedidos acepta capturas
o fotografías comprimidas de la tabla SAP con las columnas Material, Texto
breve de material, UM, Precio, Segmentos, Columna1 o Cantidad y Total. Los
archivos Excel que se subieron anteriormente siguen disponibles para descarga.
Se validan los totales de las partidas y, cuando se detecta, **TOTAL DEL
GASTO**; una discrepancia o un separador ambiguo impide la carga. Si no se
detecta el total del documento se muestra un aviso y hay que revisar los
importes. El OCR puede equivocarse: revisa los datos extraídos antes de usarlos.
Ante respuestas temporales 429, 500 o 503, el OCR de Pedidos intenta hasta
tres veces el modelo disponible, con pausas de 1.2 y 2.5 segundos. Si el
último intento devuelve 503, prueba los demás modelos configurados en
`GEMINI_FALLBACK_MODELS`, omitiendo los no disponibles (404); si todos fallan,
se muestra el error.

El costo en Cierre y en su PDF es el importe realmente recibido repartido entre
los días de cobertura, comparado con $1,400 por PAX. Los centavos sobrantes se
asignan a los primeros días para que la suma coincida exactamente con el
surtido. Los cierres anteriores se recalculan con los datos actuales; un
importe recibido incompleto se muestra como pendiente. Quien tenga acceso a
Cierre o Histórico puede ver solo el costo agregado de pedidos archivados,
sin acceder al detalle ni a sus archivos.

Después de la migración de postres, aplica en orden
`supabase/migrations/20261206030000_table_timers.sql` y
`supabase/migrations/20261206040000_warehouse_orders.sql`. El pedido utiliza
el bucket privado `warehouse-orders` y requiere `GEMINI_API_KEY` en el servidor.
Los cambios de estado de postres y sus marcas de tiempo comparten una transacción;
el cierre guarda una instantánea de tiempos terminados por mesa.
La migración `20261208000000_delegated_warehouse_and_dessert_cleanup.sql`
agrega título, área y notas a los pedidos. El acceso efectivo de edición permite
cargar, editar y eliminar pedidos e insumos; lectura solo permite consultarlos.
Pastelería tiene edición por defecto, sujeta a la delegación configurada.

Las fotos de evidencia y pedidos se convierten en el navegador a JPEG (calidad
0.78, lado máximo de 1400 px) y se reducen si es necesario para no superar
350 KiB. El PDF de cierre espera a que carguen todas las imágenes y avisa si
alguna falla, en lugar de imprimir evidencia incompleta.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
