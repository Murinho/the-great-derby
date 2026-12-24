import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, useLocation } from "react-router";
import "./style.css";
import { ParticipantMasthead } from "./participant-masthead.js";

const Participant = lazy(() => import("./participant.js"));
const Admin = lazy(() => import("./admin.js"));
const Broadcast = lazy(() => import("./broadcast.js"));

function SurfaceMasthead() {
  const { pathname } = useLocation();
  // The participant route owns its masthead so it can show the selected edition.
  return pathname === "/" ? null : <ParticipantMasthead session={null} />;
}

const client = new QueryClient();
const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
createRoot(root).render(
  <QueryClientProvider client={client}>
    <BrowserRouter>
      <SurfaceMasthead />
      <main>
        <Suspense fallback={<p>Cargando…</p>}>
          <Routes>
            <Route path="/" element={<Participant />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/tv" element={<Broadcast />} />
            <Route path="*" element={<h2>Página no encontrada</h2>} />
          </Routes>
        </Suspense>
      </main>
      <footer>
        Los importes en $ son puntos ficticios sin valor monetario.
      </footer>
    </BrowserRouter>
  </QueryClientProvider>,
);
