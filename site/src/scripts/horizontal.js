// El celular acostado: ancho de sobra y muy poco alto. Es la misma consulta que usa styles/horizontal.css.
export const HORIZONTAL = "(orientation: landscape) and (max-height: 500px) and (max-width: 1100px)";
export const isHorizontal = () => matchMedia(HORIZONTAL).matches;
