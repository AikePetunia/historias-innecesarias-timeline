/** Una historia con lugar propio en el mapa. `z`: solo se sabe la ciudad o la zona. */
export type Point = {
  id: string; slug: string; t: string; d: string; p: string; c: string;
  r: number; ar: string; lat: number; lng: number; z: number;
};

export type Events = {
  /** Se tocó un punto (o un grupo que ya no se puede separar: llegan varios). */
  onPick: (ids: string[]) => void;
  /** Se tocó el mapa fuera de los puntos. */
  onBackground: () => void;
  /** La persona movió o acercó el mapa (no cuando lo mueve la página). */
  onUserMove: () => void;
};

export type Colors = { cat: (c: string) => string; accent: string; bg: string; ink: string };

/** `pad`: parte del recuadro tapada por el panel, para centrar en lo que queda libre. */
export type Pad = { left: number; bottom: number };

export interface Engine {
  kind: "3d" | "2d";
  setPoints(points: Point[]): void;
  /** Resalta una historia y traza líneas punteadas hacia las cercanas. */
  select(from: Point | null, to: Point[]): void;
  zoom(): number;
  goTo(lat: number, lng: number, zoom: number, pad: Pad): void;
  fit(points: Point[]): void;
  world(): void;
  zoomBy(step: number): void;
  theme(dark: boolean, colors: Colors): void;
  resize(): void;
  destroy(): void;
}

/**
 * Vista de inicio: el mundo. En pantallas apaisadas no entra de Ushuaia al norte de Europa sin repetir un pedazo
 * a los costados; con el centro en 29° E lo repetido cae en el Pacífico, entre Nueva Zelanda y California,
 * donde no hay historias, así ningún punto aparece dos veces.
 */
export const WORLD_CENTER = { lat: 5, lng: 29 };
/** Ancho en píxeles que tiene que medir el mundo para esa vista. */
export const worldWidth = (el: HTMLElement) => Math.max(Math.min(el.clientHeight / 0.4, el.clientWidth), el.clientWidth * 0.87);

export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
