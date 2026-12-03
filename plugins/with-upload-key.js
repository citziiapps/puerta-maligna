// Firma las builds Release de Android con la clave de subida de Google Play.
// La clave y sus contraseñas viven fuera del repo, en ~/.gradle/gradle.properties (PM_UPLOAD_*).
// Sin esas propiedades, Release sigue firmándose con la clave de debug (útil para probar).
const { withAppBuildGradle } = require('expo/config-plugins');

const RELEASE = `signingConfigs {
        release {
            if (project.hasProperty('PM_UPLOAD_STORE_FILE')) {
                storeFile file(PM_UPLOAD_STORE_FILE)
                storePassword PM_UPLOAD_STORE_PASSWORD
                keyAlias PM_UPLOAD_KEY_ALIAS
                keyPassword PM_UPLOAD_KEY_PASSWORD
            }
        }`;
const USE = "signingConfig project.hasProperty('PM_UPLOAD_STORE_FILE') ? signingConfigs.release : signingConfigs.debug";

function apply(gradle) {
  if (gradle.includes('PM_UPLOAD_STORE_FILE')) return gradle;
  const out = gradle
    .replace('signingConfigs {', RELEASE)
    .replace(/(signed-apk-android\.\s*\n\s*)signingConfig signingConfigs\.debug/, `$1${USE}`);
  if (!out.includes(USE)) throw new Error('with-upload-key: no encontré la firma de release en build.gradle');
  return out;
}

module.exports = (config) => withAppBuildGradle(config, (c) => {
  c.modResults.contents = apply(c.modResults.contents);
  return c;
});
module.exports.apply = apply;
