import React, { Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
// The type, served from this site: IBM Plex Sans Arabic draws Arabic and Latin as one family,
// and a phone without a good Arabic face no longer falls back to whatever it has. Self-hosted,
// so a visitor's address goes to no font service.
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import './styles.css';
import ErrorBoundary from './ErrorBoundary.jsx';
import { ToastHost } from './toast.jsx';
import { supabase, authReturn } from './supabase.js';

// Two doors, loaded apart. Everything used to arrive in one 540 KB file, so a visitor who only
// read the landing page downloaded the whole signed-in app — jobs, scoring, settings — first.
const App = lazy(() => import('./App.jsx'));
const Landing = lazy(() => import('./Landing.jsx'));

/** Someone who is, or is becoming, signed in — or who asked for a page the app itself serves. */
function wantsApp() {
  if (authReturn.state !== 'none') return true;                       // back from a sign-in link
  if (/^#(privacy|help|job\/)/.test(location.hash)) return true;      // pages only the app draws
  try {
    const ref = new URL(import.meta.env.VITE_SUPABASE_URL).hostname.split('.')[0];
    return !!localStorage.getItem(`sb-${ref}-auth-token`);
  } catch { return true; }                                             // unsure: the app decides
}

function Boot() {
  const [app, setApp] = useState(wantsApp);
  // Signed in from the landing page (the code box): the app takes over at once.
  useEffect(() => {
    if (app) return;
    const { data } = supabase.auth.onAuthStateChange((_e, s) => { if (s) setApp(true); });
    return () => data.subscription.unsubscribe();
  }, [app]);
  return (
    <Suspense fallback={<div className="boot" aria-busy="true" />}>
      {app ? <App /> : <Landing />}
    </Suspense>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary><ToastHost><Boot /></ToastHost></ErrorBoundary>
  </React.StrictMode>
);
