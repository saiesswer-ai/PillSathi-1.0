import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { cn } from '@/src/lib/utils';

const NAV_LINKS = [
  { to: '/upload', label: 'Upload' },
  { to: '/verify', label: 'Verification' },
  { to: '/plan', label: 'Patient Plan' },
  { to: '/daily-guide', label: 'Daily Guide' },
  { to: '/caregiver', label: 'Caregivers' },
  { to: '/demo', label: 'Demo Mode' },
];

export function PillSathiMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn('h-7 w-7 shrink-0', className)}
    >
      <rect width="32" height="32" rx="8" fill="#0F2744" />
      <path
        d="M16 7.5V24.5M7.5 16H24.5"
        stroke="#FAF9F6"
        strokeWidth="2.75"
        strokeLinecap="round"
      />
      <circle cx="22.5" cy="9.5" r="3" fill="#14B8A6" />
    </svg>
  );
}

export function Navbar() {
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-[#E2DDD3] bg-[#FAF9F6]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <Link
          to="/"
          className="flex items-center gap-2.5 text-[#0F2744] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D7377] rounded-md"
        >
          <PillSathiMark />
          <span className="font-display text-lg font-bold tracking-tight">
            PillSathi
          </span>
        </Link>

        {/* Zone 2: 6 concise single-line nav links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-5 lg:gap-6"
        >
          {NAV_LINKS.map((link) => {
            const isActive =
              location.pathname === link.to ||
              location.pathname.startsWith(`${link.to}/`);
            return (
              <Link
                key={link.to}
                to={link.to}
                className={cn(
                  'relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D7377] rounded-sm',
                  isActive
                    ? 'text-[#0F2744] font-semibold'
                    : 'text-[#475569] hover:text-[#0F2744]'
                )}
              >
                {link.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[19px] h-0.5 bg-[#0D7377]"
                  />
                )}
              </Link>
            );
          })}
        </nav>

        {/* Zone 3: Primary Action + Mobile Menu Trigger */}
        <div className="flex items-center gap-3 shrink-0">
          <Button
            variant="teal"
            size="sm"
            onClick={() => navigate('/upload')}
            className="hidden sm:inline-flex"
          >
            Upload Prescription
          </Button>
          <button
            type="button"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#D5CFC2] bg-white text-[#0F2744] md:hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D7377]"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="border-t border-[#E2DDD3] bg-[#FAF9F6] px-4 py-4 md:hidden">
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {NAV_LINKS.map((link) => {
              const isActive =
                location.pathname === link.to ||
                location.pathname.startsWith(`${link.to}/`);
              return (
                <Link
                  key={link.to}
                  to={link.to}
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    'flex min-h-[44px] items-center rounded-lg px-3 text-sm font-medium transition-colors',
                    isActive
                      ? 'bg-[#0F2744] text-white'
                      : 'text-[#0F2744] hover:bg-[#F2EFE9]'
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
            <Button
              variant="teal"
              size="default"
              className="mt-2 w-full"
              onClick={() => {
                setMobileOpen(false);
                navigate('/upload');
              }}
            >
              Upload Prescription
            </Button>
          </nav>
        </div>
      )}
    </header>
  );
}
