# NutriApp

App web instalable para Android: compartes la foto del plato desde la galería, pones el peso y calcula kcal y macros.

## Cómo calcula
1. **Gemini** identifica los alimentos y reparte el peso entre ellos. No da calorías.
2. **USDA FoodData Central** pone kcal, proteína, grasa e hidratos por 100 g.
3. Corriges los gramos o el aceite si hace falta, y registras.
4. Las **recetas propias** (ingredientes en crudo + peso cocinado) no usan la IA: son lo más preciso.
5. **Peso → Calibración** compara lo registrado con la tendencia de tu peso y calcula tu gasto real.

## 1. Publicarla gratis con GitHub Pages (una vez, desde el ordenador)
1. Crea una cuenta en github.com si no la tienes.
2. Nuevo repositorio (por ejemplo `nutriapp`), público.
3. «Add file → Upload files» y sube **todo el contenido de esta carpeta**, incluida `icons/`.
4. Settings → Pages → Source: «Deploy from a branch», rama `main`, carpeta `/ (root)` → Save.
5. En 1-2 minutos estará en `https://TU_USUARIO.github.io/nutriapp/`.

Las claves **no** van en el código: se guardan solo en tu móvil, así que el repositorio puede ser público.

## 2. Instalarla en el móvil
1. Abre esa dirección en **Chrome** para Android.
2. Menú ⋮ → «Añadir a pantalla de inicio» → «Instalar».
3. Abre la app → ⚙️ Ajustes → pega tus claves → Guardar.
   - Gemini: Google AI Studio → «Get API key». En «Modelo», pon el modelo Flash vigente.
   - USDA: gratis en https://fdc.nal.usda.gov/api-key-signup
4. Recomendado: en Google Cloud, restringe la clave de Gemini a tu dirección `TU_USUARIO.github.io`.

## 3. Uso diario
- **Galería → 1-3 fotos del mismo plato → Compartir → NutriApp** → escribe el peso → Calcular → ajusta el aceite → Registrar.
- Dentro de la app: «📸 Hacer foto» abre la cámara (cada foto se suma, hasta 3) o toca el recuadro para elegir de la galería. También puedes escribir la comida con gramos o registrar una ración de receta.
- **Hoy**: marca si es día activo o tranquilo para ver cuánto te queda.
- **Peso**: pésate en ayunas 3-4 veces por semana; la calibración aparece tras 14 días y 4 pesajes.

## Datos
Todo se guarda en el navegador del móvil. Usa **Ajustes → Exportar** de vez en cuando: si borras los datos de Chrome o desinstalas la app, se pierden.

## Actualizar
Si cambias archivos, súbelos de nuevo a GitHub y cambia `VERSION` en `sw.js` (por ejemplo, `nutriapp-v2`) para que el móvil descargue la versión nueva.

## Limitaciones
- USDA es estadounidense: mira entre corchetes el alimento elegido y corrige o crea una receta si no encaja.
- No está probada contra Gemini y USDA reales ni en un móvil real: solo con respuestas simuladas.
