import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { inject } from '@vercel/analytics';
import App from './App';
import FractalHome from './FractalHome';
import VicsekApp from './VicsekApp';
import './index.css';

inject();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {window.location.pathname.replace(/\/$/, '') === '/vicsek' ? <VicsekApp /> : window.location.pathname === '/' ? <FractalHome /> : <App />}
  </StrictMode>,
);
