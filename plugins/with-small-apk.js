// Release de Android más ligera: R8 minifica el código y shrinkResources quita recursos sin usar.
// Solo arm64-v8a: todos los móviles de gama media/alta actuales (x86 son emuladores, v7a móviles muy viejos).
// ponytail: deja fuera dispositivos de 32 bits; añade armeabi-v7a aquí si Play Console muestra demanda.
// Va en un plugin porque android/ se regenera con `expo prebuild` y perdería el cambio.
const { withGradleProperties } = require('expo/config-plugins');

const PROPS = {
  'android.enableMinifyInReleaseBuilds': 'true',
  'android.enableShrinkResourcesInReleaseBuilds': 'true',
  reactNativeArchitectures: 'arm64-v8a',
};

module.exports = (config) =>
  withGradleProperties(config, (c) => {
    for (const [key, value] of Object.entries(PROPS)) {
      c.modResults = c.modResults.filter((p) => !(p.type === 'property' && p.key === key));
      c.modResults.push({ type: 'property', key, value });
    }
    return c;
  });
