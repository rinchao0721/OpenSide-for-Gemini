import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/globals.css';
import { PairingApp } from './PairingApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PairingApp />
  </StrictMode>
);
