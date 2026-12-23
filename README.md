# Grupo PAUSA — Sitio Web y Plataforma Administrativa

Monorepo del sitio web institucional, plataforma administrativa y API backend de **Grupo PAUSA (Consultora)**.

## Estructura del proyecto

```text
grupo-pausa/
├── web/                # Sitio público institucional (Astro)
├── admin/              # Panel administrativo (React + Vite)
├── backend/            # API REST (Node.js + Hono + TypeScript)
└── docker-compose.yml  # Base de datos PostgreSQL para desarrollo local
```

## Tecnologías y dependencias principales

* **Sitio público (`web/`):** Astro (plantilla Minimal, CSS nativo sin Tailwind).
* **Panel administrativo (`admin/`):** Vite, React, TypeScript y `react-router-dom`.
* **Backend (`backend/`):** Node.js, TypeScript, Hono (`@hono/node-server`), `pg` (cliente PostgreSQL), `dotenv` y `tsx` (ejecución en desarrollo).
* **Base de datos:** PostgreSQL 16 (`postgres:16-alpine` vía Docker).

## Requisitos previos

* **Node.js** (v18+ o v20+ LTS recomendado) y **npm**
* **Docker** y **Docker Compose**

## Instalación inicial

Clonar el repositorio e instalar las dependencias de cada carpeta:

```bash
# Sitio público
cd web && npm install

# Panel administrativo
cd ../admin && npm install

# Backend
cd ../backend && npm install
```

## Variables de entorno

Crear un archivo `.env` dentro de `backend/` con la conexión a la base de datos local:

```env
DATABASE_URL=postgres://pausa_user:pausa_dev_password@localhost:5432/grupo_pausa
PORT=3000
```

## Cómo levantar el entorno en desarrollo

### 1. Base de datos (PostgreSQL)

Desde la raíz del proyecto:

```bash
docker compose up -d
```

* **Puerto:** `5432`
* **Base de datos:** `grupo_pausa`
* **Usuario:** `pausa_user`
* **Contraseña:** `pausa_dev_password`

Para detenerla:

```bash
docker compose down
```

### 2. Backend (`backend/`)

```bash
cd backend
npx tsx watch src/index.ts
```

*(Una vez que agregues un script `"dev"` en `backend/package.json`, podrás usar `npm run dev`).*

### 3. Sitio público (`web/`)

```bash
cd web
npm run dev
```

Disponible por defecto en `http://localhost:4321`.

### 4. Panel administrativo (`admin/`)

```bash
cd admin
npm run dev
```

Disponible por defecto en `http://localhost:5173`.
