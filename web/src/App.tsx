import { Navigate, Route, Routes } from "react-router-dom";
import JoinPage from "./worker/JoinPage";
import WorkerHome from "./worker/WorkerHome";
import Tutorial from "./worker/Tutorial";
import AdminApp from "./admin/AdminApp";

export default function App() {
  return (
    <Routes>
      <Route path="/join" element={<JoinPage />} />
      <Route path="/tutorial" element={<Tutorial />} />
      <Route path="/" element={<WorkerHome />} />
      <Route path="/admin/*" element={<AdminApp />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
