/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { PrescriptionProvider } from '@/src/context/PrescriptionContext';
import { Navbar } from '@/src/components/layout/Navbar';
import { Footer } from '@/src/components/layout/Footer';
import { LandingPage } from '@/src/pages/LandingPage';
import { UploadPage } from '@/src/pages/UploadPage';
import { VerificationPage } from '@/src/pages/VerificationPage';
import { PatientPlanPage } from '@/src/pages/PatientPlanPage';
import { DailyGuidePage } from '@/src/pages/DailyGuidePage';
import { CaregiverDashboardPage } from '@/src/pages/CaregiverDashboardPage';
import { DemoModePage } from '@/src/pages/DemoModePage';

export default function App() {
  return (
    <BrowserRouter>
      <PrescriptionProvider>
        <div className="flex min-h-screen flex-col bg-[#FAF9F6] text-[#0F2744]">
          <Navbar />
          <main className="flex-1">
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/upload" element={<UploadPage />} />
              <Route path="/verify" element={<VerificationPage />} />
              <Route path="/verify/:id" element={<VerificationPage />} />
              <Route path="/plan" element={<PatientPlanPage />} />
              <Route path="/plan/:id" element={<PatientPlanPage />} />
              <Route path="/daily-guide" element={<DailyGuidePage />} />
              <Route path="/daily-guide/:id" element={<DailyGuidePage />} />
              <Route path="/caregiver" element={<CaregiverDashboardPage />} />
              <Route path="/demo" element={<DemoModePage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>
          <Footer />
        </div>
      </PrescriptionProvider>
    </BrowserRouter>
  );
}
