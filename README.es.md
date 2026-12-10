<div align="center">

<img src="assets/icon.svg" width="88" height="88" alt="Crowd Decides">

# Crowd Decides

**Envía un enlace. Decidid juntos.**

Crea una encuesta rápida y deja que tus amigos decidan.

[English](README.md) · [Русский](README.ru.md) · **Español**

![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white) ![JavaScript ES modules](https://img.shields.io/badge/JavaScript-ES_modules-F7DF1E?style=flat-square&logo=javascript&logoColor=black) ![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?style=flat-square&logo=sqlite&logoColor=white) ![No dependencies](https://img.shields.io/badge/dependencies-0-2E7D32?style=flat-square) [![Verify](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml/badge.svg)](https://github.com/den9911/crowd-decides/actions/workflows/verify.yml)

**[Demo (frontend estático)](https://den9911.github.io/crowd-decides/)**

</div>

[Funciones](#funciones) · [Tecnologías](#tecnologías) · [Inicio rápido](#inicio-rápido) · [Despliegue](#despliegue) · [Licencia](#licencia)

![Crowd Decides con la interfaz en inglés](assets/preview.jpg)

## Funciones

- Encuestas de 2 a 6 opciones distintas, respuesta única o múltiple
- **Programar una reunión**: 2–6 franjas en UTC, mostradas en la hora local de cada visitante
- Fecha límite opcional y resultados ocultos hasta el cierre
- Enlaces imposibles de adivinar; el creador cierra la votación o crea una similar desde el mismo navegador
- Borradores locales, encuestas recientes en el navegador, interfaz en inglés y ruso, tema del sistema, claro u oscuro

## Tecnologías

| Capa | Implementación |
| --- | --- |
| Interfaz | HTML · CSS · módulos ES nativos, sin frameworks ni fuentes remotas |
| Servidor | HTTP integrado de Node.js 24+ y `node:sqlite` |
| Pruebas | `node --test` (83 pruebas) y prueba de humo en Chromium en GitHub Actions |

## Inicio rápido

```sh
npm start        # http://localhost:3000, datos en data/minute.sqlite
npm test
npm run check
```

Sin instalación ni compilación. `node server/index.mjs --check` valida la dirección, la configuración y la carpeta de datos sin iniciar el servidor.

## Despliegue

Define `PUBLIC_ORIGIN` (origen HTTPS exacto) y un `DATA_DIR` persistente, y usa un proxy inverso HTTPS. Incluye Dockerfile, Caddy, systemd y `.env.example`. GitHub Pages solo aloja el frontend estático; el backend de Node.js se despliega aparte.
Copias de seguridad, moderación y límites: [OPERATIONS.md](OPERATIONS.md) (en inglés) · Cambios: [CHANGELOG.md](CHANGELOG.md).

El voto anónimo desde el navegador no verifica identidades: una nueva sesión puede volver a votar.

## Licencia

Lee los términos completos en [LICENSE](LICENSE).

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

---

[Más de den9911](https://github.com/den9911) · [Informar de un problema](https://github.com/den9911/crowd-decides/issues)
