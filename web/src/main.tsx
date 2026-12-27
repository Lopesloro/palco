import '@fontsource-variable/geist';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { boot } from './store';
import './styles.css';

boot();
// nothing needs to move while another app or tab is in front
const rest = () => document.body.toggleAttribute('data-away', !document.hasFocus());
for (const e of ['focus', 'blur']) window.addEventListener(e, rest);
rest();
createRoot(document.getElementById('root')!).render(<App />);
