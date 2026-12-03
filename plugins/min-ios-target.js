// Xcode 27 no compila pods con iOS mínimo < 15. Algunas librerías aún declaran 13.4/14.0,
// así que subimos su deployment target en el post_install del Podfile.
// ponytail: borrar cuando Skia, Reanimated, Worklets, AsyncStorage y AudioAPI declaren >= 15.
const { withPodfile } = require('expo/config-plugins');

const MIN = '15.1';
const SNIPPET = `
    # min-ios-target
    installer.pods_project.targets.each do |t|
      t.build_configurations.each do |c|
        if c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'].to_f < ${MIN}
          c.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '${MIN}'
        end
      end
    end`;

module.exports = (config) =>
  withPodfile(config, (cfg) => {
    const src = cfg.modResults.contents;
    if (!src.includes('# min-ios-target')) {
      cfg.modResults.contents = src.replace(/(post_install do \|installer\|)/, `$1${SNIPPET}`);
    }
    return cfg;
  });
