import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

// Pages is a static entry point. Studio and the reader need the same-origin Worker API.
if (location.hostname === 'rishisharma029.github.io' && location.pathname.startsWith('/sketchbook-portfolio/')) {
  location.replace('https://lily-sketchbooks.i-rishisharma2007.workers.dev/' + location.hash);
}

// Cover artwork synchronously, including while the browser freezes a background tab.
const hideArtwork = () => document.documentElement.classList.add('artwork-hidden');
const restoreArtwork = () => {
  if (!document.hidden && document.hasFocus()) document.documentElement.classList.remove('artwork-hidden');
};
window.addEventListener('blur', hideArtwork);
window.addEventListener('focus', restoreArtwork);
window.addEventListener('pagehide', hideArtwork);
window.addEventListener('pageshow', restoreArtwork);
document.addEventListener('visibilitychange', () => document.hidden ? hideArtwork() : restoreArtwork());
if (document.hidden || !document.hasFocus()) hideArtwork();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
