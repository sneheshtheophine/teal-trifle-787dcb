// Basix connection settings.
// The publishable key below is Supabase's browser key: it is meant to be public and only
// allows what the database security rules (RLS) allow for the signed-in person.
// Never put the service_role key, the secret key or the ANTHROPIC_API_KEY in this file.
window.EZB_CONFIG = {
  url: 'https://wisiuxifafojayhacbbc.supabase.co',
  // Public "anon" key (browser-safe). The newer sb_publishable_ key also works here.
  key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Indpc2l1eGlmYWZvamF5aGFjYmJjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI0MjE3NDUsImV4cCI6MjEwNzk5Nzc0NX0.G-QURR6fkgzRosnabzrkSRBFBbNDk3hFPfrHsk6m6Xk',
  project: { ref: 'wisiuxifafojayhacbbc', region: 'Seoul (ap-northeast-2)', plan: 'Pro' },
  site: 'https://ezybill4u.netlify.app',
  firm: 'Basics Tax Consultancy SPS LLC',
};
