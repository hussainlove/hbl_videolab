import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    try {
      if (!localStorage.getItem('hbl_active_export_job_v1')) {
        void updateSW(true);
      }
    } catch {
      void updateSW(true);
    }
  },
});

createRoot(document.getElementById('root')!).render(<App />);
