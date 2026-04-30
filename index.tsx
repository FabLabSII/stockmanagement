import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

// Lire le type d'URL AVANT que supabase-js efface le hash de façon asynchrone.
// supabase-js v2 appelle window.history.replaceState() dès la création du client,
// ce qui efface #access_token=...&type=invite avant nos useEffect React.
;(function earlyAuthCheck() {
  const hash   = new URLSearchParams(window.location.hash.substring(1));
  const search = new URLSearchParams(window.location.search);
  const type   = search.get('type') || hash.get('type');
  if (type === 'invite' || type === 'recovery') {
    sessionStorage.setItem('awaitingPasswordSetup', type);
  }
})();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
