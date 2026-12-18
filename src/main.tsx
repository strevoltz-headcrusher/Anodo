import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { CaptureOverlay } from './components/CaptureOverlay';
import './styles.css';

// A mesma página serve a janela principal e as telas de recorte (index.html?recorte=0).
const recorte = new URLSearchParams(window.location.search).get('recorte');

createRoot(document.getElementById('root')!).render(
  <StrictMode>{recorte !== null ? <CaptureOverlay index={Number(recorte)} /> : <App />}</StrictMode>,
);
