import type { APIRoute } from "astro";
import { build } from "./llms.txt";

export const GET: APIRoute = ({ site }) => build(site, true);
