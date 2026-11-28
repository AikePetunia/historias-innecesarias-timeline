// Licencia AGPL-3.0-only (ver ../LICENSE), con un término adicional de atribución: ver ../NOTICE.md
// @ts-check
import { defineConfig } from 'astro/config';

// URL pública: SITE_URL si está; si no, el dominio elegido del proyecto en Vercel.
const site = process.env.SITE_URL || 'https://hi-en-el-tiempo.vercel.app';

// https://astro.build/config
export default defineConfig({ site, trailingSlash: 'ignore' });
