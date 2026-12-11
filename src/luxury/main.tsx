import React from 'react';
import ReactDOM from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../styles.css';
import './luxury.css';
import LuxuryApp from './LuxuryApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><LuxuryApp /></React.StrictMode>,
);
