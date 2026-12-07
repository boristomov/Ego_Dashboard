import { Routes, Route, Navigate } from "react-router-dom";
import { Layout } from "./components/Layout";
import { DashboardPage } from "./pages/DashboardPage";
import { CataloguePage } from "./pages/CataloguePage";
import { PostprocessingPage } from "./pages/PostprocessingPage";
import { ClientConnectionsPage } from "./pages/ClientConnectionsPage";
import { StationsPage } from "./pages/StationsPage";
import { MonitoringPage } from "./pages/MonitoringPage";
import { AdminPage } from "./pages/AdminPage";
import { WelcomePage } from "./pages/WelcomePage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { TwinPage } from "./pages/TwinPage";
import { AnnotationsPage } from "./pages/AnnotationsPage";
import { SetupPasswordPage } from "./pages/SetupPasswordPage";
import { MyPage } from "./pages/MyPage";
import { TrainingPage } from "./pages/TrainingPage";
import { AccessProvider } from "./context/AccessGate";
import { AuthProvider, useAuth } from "./context/Auth";

export default function App() {
  return (
    <AuthProvider>
      <AccessProvider>
        <AppRoutes />
      </AccessProvider>
    </AuthProvider>
  );
}

function AppRoutes() {
  const { role, isTeam, isAdmin, isDev, ready } = useAuth();

  // Until the stored session is read, every visitor looks public, and the
  // public routes would redirect a deep link (a Training lesson, /stations)
  // to /welcome before the real role's routes exist. Reading it is local and
  // takes a moment.
  if (!ready) return null;

  // Clients see the welcome walkthrough and the data browser — no internal
  // pages. Signed-in clients are exempt from the public transfer allowance.
  if (role === "client") {
    return (
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Navigate to="/welcome" replace />} />
          <Route path="/welcome" element={<WelcomePage />} />
          <Route path="/catalogue" element={<CataloguePage />} />
          <Route path="/training/*" element={<TrainingPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/setup" element={<SetupPasswordPage />} />
          <Route path="*" element={<Navigate to="/welcome" replace />} />
        </Route>
      </Routes>
    );
  }

  // Operators: their own performance dashboard and the training manual.
  if (role === "operator") {
    return (
      <Routes>
        <Route element={<Layout />}>
          <Route path="/me" element={<MyPage />} />
          <Route path="/training/*" element={<TrainingPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/setup" element={<SetupPasswordPage />} />
          <Route path="*" element={<Navigate to="/me" replace />} />
        </Route>
      </Routes>
    );
  }

  // Devs and Leads see the full platform; Client connections is Devs only.
  if (isTeam) {
    return (
      <Routes>
        <Route element={<Layout />}>
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/catalogue" element={<CataloguePage />} />
        <Route path="/postprocessing" element={<PostprocessingPage />} />
        {isAdmin && <Route path="/stations" element={<StationsPage />} />}
        {isAdmin && <Route path="/monitoring" element={<MonitoringPage />} />}
        {isAdmin && <Route path="/twin" element={<TwinPage />} />}
        {isAdmin && <Route path="/annotations" element={<AnnotationsPage />} />}
        {isAdmin && <Route path="/admin" element={<AdminPage />} />}
        {isDev && <Route path="/clients" element={<ClientConnectionsPage />} />}
        <Route path="/me" element={<MyPage />} />
        <Route path="/training/*" element={<TrainingPage />} />
        <Route path="/setup" element={<SetupPasswordPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Route>
      </Routes>
    );
  }

  // Public (anonymous): a welcome walkthrough + the demo catalogue. Any other
  // path redirects back to the welcome page.
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/welcome" replace />} />
        <Route path="/welcome" element={<WelcomePage />} />
        <Route path="/catalogue" element={<CataloguePage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/setup" element={<SetupPasswordPage />} />
        <Route path="*" element={<Navigate to="/welcome" replace />} />
      </Route>
    </Routes>
  );
}
