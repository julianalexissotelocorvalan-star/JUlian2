# 🌸 Cuñadas Chic — Sistema para Ventas en TikTok Live

Aplicación web *mobile-first* para **Cuñadas Chic**, pensada para anotar ventas en segundos durante los vivos de TikTok y coordinar cobros, datos de clientas y despachos entre un equipo de 3 personas. Lista para desplegar en **Vercel Serverless + Neon PostgreSQL** o correr en local con **SQLite**.

---

## 📱 Pantallas Actuales (4 Pestañas)

1. **🎙️ Anotar (Vivo):**
   - Carga ultrarrápida en 1 paso sin catálogo previo (*código inventado, precio, clienta, descripción y fardo opcional*).
   - Chips de clientas activas hoy y modo *"Seguir anotando prendas para la misma clienta"* (destildando automáticamente *"Ya pagó en el acto"* para evitar cobros por error).
   - Aviso si el mismo código ya fue anotado hoy y lista expandible (*"Ver todas las de hoy"*).
2. **📦 Cobros y Envíos:**
   - **Falta Pagar:** prendas agrupadas por clienta con botón **Ya pagó todo**, cobro individual (`✓`) si paga una sola prenda, **💬 WhatsApp** directo, **📋 Copiar resumen** y baja por prenda (`✕`).
   - **Para Despachar:** paquetes agrupados por clienta con alerta si le quedan otras prendas sin pagar, acceso rápido para completar datos de envío, **Marcar como enviado** y botón `↩️` para deshacer.
   - **Entregados:** historial agrupado por paquete con responsables (*Anotó / Cobró / Despachó*) y opción `↩️` para volver a *Para Despachar*.
   - **Bajas:** ventas canceladas con quién las dio de baja y botón **♻️ Reactivar** para volverlas a *Falta Pagar*.
3. **👥 Clientas:**
   - Directorio para completar datos recibidos por WhatsApp (nombre real, `@tiktok`, WhatsApp normalizado automáticamente a formato argentino `+549`, método de envío, dirección, localidad y notas).
   - Listado desplegable de prendas acumuladas por clienta.
   - Herramienta **🔀 Unificar** para fusionar fichas duplicadas sin perder ventas, y borrado seguro de fichas vacías (solo administradoras).
4. **📊 Control (Solo Administradoras):**
   - Resumen de plata (*invertido en fardos, total cobrado y pendiente de cobro*).
   - **¿Quién hizo qué?:** bitácora de auditoría con filtros por integrante, tipo de acción y buscador con *debounce* y cancelación de búsquedas viejas.
   - **Fardos:** seguimiento de recupero por fardo (solo ventas cobradas, excluyendo reservas y bajas).
   - **Equipo:** gestión de usuarias, roles y activación/desactivación.

---

## 🔒 Seguridad y Sincronización Multiusuario

- **Autenticación sin dependencias:** contraseñas con `scrypt` + salt aleatorio y sesiones firmadas con HMAC-SHA256 en cookie `HttpOnly` (`SameSite=Lax`, `Secure` en HTTPS/Vercel).
- **Protección contra fuerza bruta:** límite de intentos fallidos en `/api/auth/login` (8 intentos en 10 minutos por IP + usuario -> `429`).
- **Control de acceso (RBAC) en backend:** rutas sensibles (`/api/metrics`, escritura/borrado de fardos, `/api/expenses*`, borrado de clientas, `/api/users*` y `/api/activity`) exigen rol `admin`.
- **Sincronización entre celulares:** la app actualiza datos al volver a la pestaña/pantalla, al cambiar de sección (con *throttle*) y con el botón **🔄** en la barra superior. Las acciones en lote son idempotentes y evitan registros duplicados o de `0 prendas`.
- **Base de datos dual:** PostgreSQL en **Neon** cuando existe `DATABASE_URL` o `POSTGRES_URL`, y SQLite local (`database.sqlite`) en desarrollo local.

---

## 🚀 Inicio Local

1. Hacé doble clic sobre [iniciar_sistema.bat](iniciar_sistema.bat) o ejecutá:
   ```powershell
   npm start
   ```
2. Abrí **`http://localhost:3000`** en tu navegador.
   - Si es la primera vez y no hay usuarias creadas, la app te guía para crear la cuenta **administradora inicial** (por ejemplo, Yanet).

---

## ☁️ Despliegue en Vercel + Neon

1. **GitHub:** subí el repositorio a tu cuenta de GitHub (`main`).
2. **Neon:** creá un proyecto en [neon.tech](https://neon.tech) y copiá la cadena de conexión (`DATABASE_URL`). Las tablas y migraciones se aplican automáticamente al iniciar.
3. **Vercel:** importá el repositorio y configurá en **Settings → Environment Variables**:
   - `DATABASE_URL` = tu connection string de Neon *(obligatoria)*.
   - `AUTH_SECRET` = cadena larga y aleatoria para firmar cookies de sesión *(recomendada)*.
   - *(Opcionales)* `ADMIN_USERNAME`, `ADMIN_DISPLAY_NAME`, `ADMIN_PASSWORD` si preferís crear la primera administradora por entorno.
   *(Referencia en [.env.example](.env.example).)*
4. Hacé **Deploy**.
