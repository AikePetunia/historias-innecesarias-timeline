Vas a leer la transcripción automática de un video del canal de YouTube argentino «Historias Innecesarias» y extraer datos para una línea del tiempo. Devolvé solo el objeto JSON del esquema.

Cómo trabajar:

- La transcripción viene de subtítulos automáticos. Tiene errores de reconocimiento ("seisa" es "Ezeiza", "rock off" es "Ruckauf"), no tiene puntuación y a veces le faltan palabras. Corregí nombres y lugares cuando estés seguro; si no, anotá la duda en `doubts`.
- Cada párrafo empieza con su marca de tiempo `[mm:ss]`. Cada `evidence` lleva la marca del párrafo de donde sale y un fragmento textual corto de ese párrafo.
- **Fecha de inicio**: el momento en que pasa el hecho central de la historia, no la fecha de publicación del video ni los antecedentes. Para "Madonna en Argentina" es la filmación de 1996, no el nacimiento de Evita. Si la historia es un tema sin hecho central, `kind` = "tema" y la fecha con precisión "ninguna", salvo que haya un momento claro.
- **Fecha de cierre**: solo si la historia tiene un desenlace posterior que el video cuenta (juicio, fallo, disculpa oficial). Si no, valor vacío y precisión "ninguna".
- Si una fecha no aparece completa, usá la precisión que realmente tiene. Nunca la completes con conocimiento propio sin decirlo en `doubts`.
- **Personas**: solo las que tienen un papel en la historia, con su rol en esta historia. Ese rol sirve para encontrar conexiones entre videos (el mismo juez en dos causas, el mismo gobernador), así que sé específico.
- **Referencias**: hechos o personas que el video trae de otra historia y que explican algo de esta. Describí la relación concreta en una frase ("después de Ramallo cambió el protocolo de rehenes que esta banda aprovechó"). Que el autor diga "tengo un video de eso" no es una relación: marcalo con `self_reference` = true y describí igual qué tiene que ver. Compartir lugar no es una relación.
- `summary` con tus palabras, sin copiar frases del video.
- **Estado** (`status`): solo para casos con víctimas o responsables. Basate en lo que dice el video al momento de publicarse.
- **Personas mencionadas** (`mentioned_people`): figuras públicas que aparecen como contexto (presidentes, gobernadores, celebridades). Sirven para cruzar videos, así que nombralas completas.
