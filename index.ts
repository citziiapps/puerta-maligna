import { registerRootComponent } from 'expo';
import { Platform } from 'react-native';

// En web, Skia necesita cargar CanvasKit (public/canvaskit.wasm) antes de importar la app
if (Platform.OS === 'web') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { LoadSkiaWeb } = require('@shopify/react-native-skia/lib/module/web');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  LoadSkiaWeb({ locateFile: (f: string) => `/${f}` }).then(() => registerRootComponent(require('./App').default));
} else {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  registerRootComponent(require('./App').default);
}
