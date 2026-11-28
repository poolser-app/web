import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { applyTheme } from './theme.ts';
import { readPreferences } from './storage.ts';
import './style.css';

let appearance: 'system' | 'light' | 'dark' = 'system';
try { appearance = readPreferences(localStorage).preferences.theme; } catch { /* Browser storage can be disabled. */ }
applyTheme(appearance);
createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>);
