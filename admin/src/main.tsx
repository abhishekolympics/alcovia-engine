import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { session } from './api';
import { Layout } from './components/Layout';
import { AddStudent } from './pages/AddStudent';
import { Attention } from './pages/Attention';
import { Config } from './pages/Config';
import { Login } from './pages/Login';
import { Outbox } from './pages/Outbox';
import { ParentForm } from './pages/ParentForm';
import { Pipeline } from './pages/Pipeline';
import { Questions } from './pages/Questions';
import { StudentApp } from './pages/StudentApp';
import { StudentDetail } from './pages/StudentDetail';
import './styles.css';

const RequireAdmin = ({ children }: { children: React.ReactElement }) => (session.token() ? children : <Navigate to="/login" replace />);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        {/* Public pages: what parents and students see. */}
        <Route path="/onboard/:token" element={<ParentForm />} />
        <Route path="/app" element={<StudentApp />} />
        <Route path="/login" element={<Login />} />
        {/* Admin */}
        <Route element={<RequireAdmin><Layout /></RequireAdmin>}>
          <Route index element={<Pipeline />} />
          <Route path="students/:id" element={<StudentDetail />} />
          <Route path="attention" element={<Attention />} />
          <Route path="outbox" element={<Outbox />} />
          <Route path="simulate" element={<AddStudent />} />
          <Route path="config" element={<Config />} />
          <Route path="questions" element={<Questions />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
