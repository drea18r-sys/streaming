# Control de Cuentas Streaming (Local y Netlify)

Sistema estilo Excel para llevar el control de ventas de cuentas de streaming, cierres semanales (`CIERRE`), reparto 50/50 con tu socio, metas semanales/mensuales, renovaciones y rankings de clientes y revendedores.

Funciona de **dos formas** con exactamente la misma interfaz:
1. **En la nube con Netlify** (para abrir desde celular, PC o donde sea, guardando los datos en **Netlify Blobs**).
2. **Local en tu computadora** (doble clic en `iniciar_sistema.bat`, guardando los datos en `streaming_ventas.db`).

---

## Cómo subirlo a Netlify (recomendado para usar desde cualquier dispositivo)

> **Importante:** No uses "Drag & Drop" (arrastrar la carpeta) en Netlify, porque Drag & Drop solo sube archivos estáticos y **no** activa la base de datos ni las funciones del servidor (`netlify/functions/api.mjs`). Usa **GitHub** (gratis y automático):

1. Sube esta carpeta completa a un repositorio en tu cuenta de **GitHub** (puede ser privado).
2. Entra a [app.netlify.com](https://app.netlify.com) → **Add new site** → **Import an existing project** → elige **GitHub** y selecciona tu repositorio.
3. Verifica que la configuración coincida con `netlify.toml` (Netlify la detecta solo):
   - **Publish directory:** `public`
   - **Functions directory:** `netlify/functions`
4. Haz clic en **Deploy site**. Netlify instalará `@netlify/blobs` automáticamente y activará tu enlace `.netlify.app`.
5. **Protege tu enlace con PIN**:
   - Al entrar a tu web en Netlify, abre **Configurar** → **Seguridad en la Nube (PIN de Acceso)** y guarda tu PIN (o configura la variable de entorno `ACCESS_PIN` en Netlify).

---

## Cómo usarlo de forma local en Windows

1. Haz doble clic en `iniciar_sistema.bat` (o ejecuta `python server.py --open`).
2. Se abrirá en `http://127.0.0.1:8765`.

## Respaldo y migración entre Local y Netlify

En **Configurar → Respaldo completo (JSON)** puedes hacer clic en **Descargar respaldo JSON** en tu versión local y luego **Restaurar JSON** en tu web de Netlify (o viceversa) para pasar todas tus ventas en 1 segundo.
