import { Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route
          path="*"
          element={
            <div className="card">
              <h1>Thank-You Santa</h1>
              <p className="muted">Screens are coming next.</p>
            </div>
          }
        />
      </Route>
    </Routes>
  );
}
