# VRChat Authorized Asset Downloader

Extensión Manifest V3 y userscript para añadir controles de descarga de paquetes de VRChat en su sitio web:

- mundos en formato `.vrcw` cuando la sesión actual puede acceder al paquete;
- avatares en formato `.vrca` únicamente cuando la cuenta conectada es la cuenta autora;
- selección de plataforma (PC, Android o iOS) y de versiones disponibles;
- validación estricta del host, la ruta, el tipo de archivo y el nombre antes de iniciar una descarga.

La versión pública **no convierte archivos de caché `__data`**, no instala ejecutables y no usa `nativeMessaging`.

> Usa esta herramienta únicamente con contenido propio o con autorización expresa. No evita controles de acceso ni bloqueos del servidor de VRChat.

## Cómo funciona

El script se ejecuta solamente en `vrchat.com`, detecta páginas y tarjetas de mundos o avatares y consulta la API usando la sesión que ya está abierta en el navegador. Antes de descargar un VRCA comprueba dos veces que `authorId` coincide con la cuenta conectada: al consultar el paquete y nuevamente al pulsar el botón.

Las descargas se aceptan únicamente desde HTTPS y desde dominios oficiales de VRChat. El service worker también valida el UUID, la ruta de archivo, la extensión esperada y un nombre de salida seguro.

VRChat conserva la decisión final. Si la API oculta una URL o responde `403`, la extensión muestra el diagnóstico y no intenta eludirlo.

## Instalación como extensión en Opera GX

1. En GitHub, pulsa **Code > Download ZIP** y extrae el ZIP en una carpeta permanente.
2. Abre `opera://extensions`.
3. Activa **Modo de desarrollador**.
4. Pulsa **Cargar desempaquetada**.
5. Selecciona la carpeta que contiene `manifest.json`.
6. Abre `https://vrchat.com/home`, inicia sesión y recarga la página.

En otros navegadores Chromium se usa el mismo proceso desde `chrome://extensions` o `edge://extensions`.

## Instalación con Tampermonkey

1. Instala Tampermonkey desde su sitio oficial o desde la tienda de tu navegador.
2. Abre [vrcwDownloader.user.js](https://raw.githubusercontent.com/maikyes/vrchat-authorized-asset-downloader/main/vrcwDownloader.user.js). Tampermonkey mostrará la pantalla de instalación.
3. Confirma la instalación del userscript.
4. Si Tampermonkey lo solicita, permite descargas y añade `vrcw` y `vrca` a sus extensiones de archivo autorizadas.
5. Inicia sesión en `vrchat.com` y recarga la página.

La extensión nativa y el userscript ofrecen la misma interfaz principal. No es necesario instalar ambos.

## Uso

1. Abre un mundo, una lista de mundos, un avatar propio o tus avatares favoritos en el sitio de VRChat.
2. Busca el control **Descargar VRCW** o **Descargar VRCA** añadido a la página.
3. Elige la plataforma y, si está disponible, la versión.
4. Pulsa descargar.

Para un avatar subido desde otra cuenta tuya, cambia primero al perfil del navegador donde esté conectada esa cuenta autora. Una URL de avatar no concede permisos entre cuentas.

## Mensajes habituales

- **Inicia sesión**: VRChat devolvió `401`; inicia sesión y recarga.
- **Usa la cuenta autora**: la cuenta conectada no coincide con el autor del avatar.
- **Sin acceso**: la sesión no puede consultar ese recurso.
- **URL oculta**: existe un paquete para la plataforma, pero VRChat no entregó su URL.
- **VRChat bloqueó el VRCA**: el servidor exige un cliente verificado o rechazó la descarga con `403`.
- **Sin paquetes / Sin plataforma**: la API no ofreció un paquete compatible.

## Privacidad y permisos

La extensión no pide ni almacena contraseñas, tokens, códigos 2FA o valores de cookies. Utiliza la sesión activa del navegador sin exportarla. Tampoco incluye analítica, telemetría ni código remoto.

| Permiso | Motivo |
| --- | --- |
| `downloads` | Guardar el VRCW o VRCA autorizado. |
| `storage` | Mantener temporalmente el estado y progreso de una descarga. |
| Acceso a dominios VRChat | Consultar metadatos y descargar únicamente desde hosts oficiales permitidos. |

## Estructura

| Archivo | Función |
| --- | --- |
| `manifest.json` | Configuración de la extensión Manifest V3. |
| `vrcwDownloader.user.js` | Detección de recursos, interfaz, validación de propiedad y selección de paquetes. |
| `background.js` | Descarga nativa y seguimiento de progreso con validaciones adicionales. |
| `popup.html`, `popup.css`, `popup.js` | Accesos rápidos de la extensión. |
| `tests/` | Pruebas de permisos, selección, seguridad y superficie pública. |

## Desarrollo y pruebas

Requiere Node.js 18 o superior. No hay dependencias de ejecución ni paquetes de terceros que instalar.

```powershell
npm run verify
```

El comando valida la sintaxis de JavaScript y ejecuta todas las pruebas con el runner integrado de Node.js.

## Origen y licencia

Este trabajo deriva de [VRCUploader/vrcw-download-script](https://github.com/VRCUploader/vrcw-download-script) y conserva su licencia. Las mejoras de compatibilidad con Opera GX, soporte Manifest V3, descarga VRCA limitada a la cuenta autora y validaciones adicionales se distribuyen bajo **GPL-3.0-or-later**. Consulta [LICENSE](LICENSE).

Proyecto comunitario no oficial; no está afiliado, respaldado ni mantenido por VRChat Inc.
