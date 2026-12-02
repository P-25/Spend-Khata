import { render } from 'preact';
import { App } from './app';
import { isPhone } from './native';
import { startPhone } from './phone';
import './styles.css';

render(<App />, document.getElementById('app')!);
startPhone();

// The phone app ships its files inside the APK, so only the website needs the offline cache.
if (import.meta.env.PROD && !isPhone && 'serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
