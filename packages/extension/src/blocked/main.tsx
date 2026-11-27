import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/globals.css';
import { BlockedApp } from './BlockedApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BlockedApp />
  </StrictMode>
);
