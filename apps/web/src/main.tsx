import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, NavLink, Route, Routes } from "react-router";
import "./style.css";

const Participant = lazy(() => import("./participant.js"));
const Admin = lazy(() => import("./admin.js"));
const Broadcast = lazy(() => import("./broadcast.js"));
const client = new QueryClient();
const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
createRoot(root).render(
  <QueryClientProvider client={client}>
    <BrowserRouter>
      <header>
        <p>EDICIÓN 2026 · NAVIDAD EN FAMILIA</p>
        <h1>Gran Derby Navideño</h1>
        <nav aria-label="Superficies">
          <NavLink to="/">Participantes</NavLink>
          <NavLink to="/admin">Administración</NavLink>
          <NavLink to="/tv">TV</NavLink>
        </nav>
      </header>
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
      <footer>Derby Coins: puntos ficticios sin valor monetario.</footer>
    </BrowserRouter>
  </QueryClientProvider>,
);
