import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { inject } from '@vercel/analytics';
import VicsekApp from './vicsek/VicsekApp';
import '@menger/theme';
import './index.css';

inject();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <VicsekApp />
  </StrictMode>,
);
