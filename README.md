# 🌸 Cuñadas Chic — Sistema de Gestión de Fardos de Ropa Usada & Vintage

Aplicación web para la administración integral de **Cuñadas Chic**, enfocada en la venta de **fardos de ropa usada, ropa americana y prendas vintage**, lista para desplegar en **Vercel Serverless + Neon PostgreSQL** con **login multiusuario, roles y registro de actividad ("quién hace qué")**.

---

## 🌟 Características Principales
- **Acceso con usuarios y roles:**
  - **Administradora (`admin`):** acceso total, gestión de usuarios (crear, editar, activar/desactivar, cambiar contraseña, borrar) y vista de **Actividad y Equipo**.
  - **Vendedora (`vendedora`):** opera el negocio (resumen, fardos, prendas, cobros/ventas y clientas) sin acceso a la gestión de usuarios ni al registro de auditoría.
- **Bitácora "Quién hace qué":** cada inicio/cierre de sesión, alta, edición, borrado, desempacado de fardo, venta o actualización de pago queda registrado con fecha/hora (Argentina), usuaria y detalle, con filtros por usuario, módulo, acción y búsqueda de texto.
- **Primera configuración guiada:** si la base de datos aún no tiene usuarios, la primera pantalla te pide crear la cuenta **administradora principal**. (Opcionalmente podés definir `ADMIN_USERNAME`, `ADMIN_DISPLAY_NAME` y `ADMIN_PASSWORD` como variables de entorno.)
- **Base de datos dual:** PostgreSQL en **Neon** cuando se configura `DATABASE_URL` o `POSTGRES_URL`, y SQLite local (`database.sqlite`) si corrés en tu PC sin esas variables.

---

## 🚀 Inicio Local

1. Hacé doble clic sobre [iniciar_sistema.bat](iniciar_sistema.bat).
2. O ejecutá en la terminal:
   ```powershell
   npm start
   ```
3. Abrí **`http://localhost:3000`** en tu navegador.
   - Si es la primera vez, creá tu usuario administradora desde la pantalla inicial.

---

## 📋 Pantallas del Sistema

1. **🏠 Resumen:** ventas totales, ganancia limpia, inversión en fardos y prendas listas para vender.
2. **📦 Mis Fardos:** control de lotes con flete, aduana, gastos y botón para desempacar prendas.
3. **👗 Mi Ropa:** inventario con SKU, talle, estado y etiquetas imprimibles.
4. **🛍️ Cobrar / Vender:** mostrador rápido con señas/anticipos, descuentos y ticket.
5. **🧾 Ventas Hechas:** historial de tickets y actualización de pagos.
6. **👥 Clientas:** directorio con WhatsApp, Instagram y señas pendientes.
7. **📋 Actividad y Equipo (solo administradoras):** quién hizo cada movimiento + gestión de usuarios.

---

## ☁️ Despliegue en Cuentas Nuevas (GitHub + Neon + Vercel)

### 1. Subir el repositorio a tu nueva cuenta de GitHub
Creá un repositorio vacío en GitHub (sin README ni `.gitignore`) y luego, desde esta carpeta:
```powershell
git remote add origin https://github.com/TU-USUARIO/TU-REPO.git
git push -u origin main
```

### 2. Crear la base de datos en tu nueva cuenta de Neon
1. Entrá a [neon.tech](https://neon.tech) y creá un proyecto nuevo.
2. Copiá el **Connection string** (`DATABASE_URL`, con `sslmode=require`).
3. No hace falta correr SQL manualmente: las tablas se crean automáticamente en la primera petición. (Si querés, también podés revisar [schema.postgres.sql](schema.postgres.sql).)

### 3. Desplegar en tu nueva cuenta de Vercel
1. Entrá a [vercel.com](https://vercel.com) → **Add New Project** → importá tu repositorio de GitHub.
2. En **Environment Variables**, agregá:
   - `DATABASE_URL` = tu connection string de Neon (obligatoria).
   - `AUTH_SECRET` = una clave larga y aleatoria para firmar las cookies de sesión (muy recomendada).
   - *(Opcional)* `ADMIN_USERNAME`, `ADMIN_DISPLAY_NAME`, `ADMIN_PASSWORD` si preferís que la administradora inicial se cree automáticamente.
   *(Referencia completa en [.env.example](.env.example).)*
3. Hacé clic en **Deploy**.
4. Abrí la URL de tu proyecto en Vercel y creá la cuenta administradora inicial (si no usaste `ADMIN_PASSWORD`).
